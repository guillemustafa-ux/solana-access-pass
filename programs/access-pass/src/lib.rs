// AccessPass — el clon Solana de BotPass (pieza #7 del portfolio, Track B 30%).
//
// Misma idea de producto que BotPassNFT.sol (Ethereum): un cliente paga y obtiene
// acceso por un período; un bot off-chain consulta si el pase sigue activo antes
// de servirle. Distinta arquitectura porque el modelo de Solana es distinto:
//
//   EVM (BotPass)                        Solana (AccessPass)
//   ─────────────────────────────────    ─────────────────────────────────────
//   El contrato guarda su estado         El programa es stateless; el estado
//   (mapping tokenId => expiresAt)       vive en cuentas separadas (PDAs)
//   msg.sender + mapping                 PDA derivada de [b"pass", wallet]
//   require(msg.value >= price)          El pago es un CPI transfer exacto:
//                                        no existe "mandar de más"
//   withdraw() onlyOwner                 No hace falta: el SOL va DIRECTO a la
//                                        tesorería en el mismo instruction
//   isActive() es una view on-chain      No hay view functions: el cliente lee
//                                        la cuenta Pass y compara localmente
//
// El pase acá NO es un NFT transferible (eso ya está hecho en la versión EVM):
// es el equivalente del BotPass v1 — un registro wallet→vencimiento — expresado
// en el idioma nativo de Solana: una PDA por suscriptor.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};

// Placeholder estándar: `anchor keys sync` lo reemplaza por el program id real
// (el pubkey de target/deploy/access_pass-keypair.json) tras el primer build.
declare_id!("E2actqtQzZvGxepWKvxb6xiyQ6LSmeYSN7U5vbu6KUC2");

/// Seed fijo de la cuenta de configuración (una sola por deploy del programa).
pub const CONFIG_SEED: &[u8] = b"config";
/// Seed base de cada pase; se combina con la wallet del suscriptor.
pub const PASS_SEED: &[u8] = b"pass";

#[program]
pub mod access_pass {
    use super::*;

    /// Crea la configuración global: quién administra, a dónde van los pagos,
    /// cuánto cuesta un período y cuánto dura. Solo puede ejecutarse una vez
    /// (el PDA [b"config"] ya existente hace revertir un segundo `init`).
    pub fn initialize(ctx: Context<Initialize>, price_lamports: u64, period_secs: i64) -> Result<()> {
        require!(period_secs > 0, AccessPassError::InvalidPeriod);

        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.treasury = ctx.accounts.treasury.key();
        config.price_lamports = price_lamports;
        config.period_secs = period_secs;
        config.bump = ctx.bumps.config;
        Ok(())
    }

    /// Suscribirse o renovar, en una sola instrucción (equivale a subscribe()
    /// + renew() de BotPassNFT juntas): paga el precio exacto y extiende el
    /// vencimiento un período.
    ///
    /// - Primera vez: `init_if_needed` crea el PDA del pase (el suscriptor
    ///   paga el rent) y el vencimiento arranca desde ahora.
    /// - Renovación con pase vigente: extiende desde `expires_at`, no desde
    ///   ahora — renovar antes de tiempo no regala días (mismo comportamiento
    ///   que el `renew` de la versión EVM).
    pub fn subscribe(ctx: Context<Subscribe>) -> Result<()> {
        let config = &ctx.accounts.config;

        // El pago: SOL del suscriptor → tesorería, vía CPI al System Program.
        // A diferencia de EVM no hay msg.value que chequear: transferimos el
        // precio exacto, y si el suscriptor no lo tiene, el transfer revierte.
        transfer(
            // anchor-lang 1.1.2: `CpiContext::new` toma el Pubkey del programa
            // invocado, no su AccountInfo (cambio de API vs versiones 0.3x).
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.subscriber.to_account_info(),
                    to: ctx.accounts.treasury.to_account_info(),
                },
            ),
            config.price_lamports,
        )?;

        let now = Clock::get()?.unix_timestamp;
        let pass = &mut ctx.accounts.pass;

        // Cuenta recién creada: expires_at = 0 → base = now.
        // Pase vigente: base = expires_at (extiende). Pase vencido: base = now.
        let base = pass.expires_at.max(now);
        pass.expires_at = base
            .checked_add(config.period_secs)
            .ok_or(AccessPassError::MathOverflow)?;
        // Idempotentes en renovación (mismos valores); necesarios en el init.
        pass.owner = ctx.accounts.subscriber.key();
        pass.bump = ctx.bumps.pass;

        emit!(Subscribed {
            owner: pass.owner,
            expires_at: pass.expires_at,
            paid: config.price_lamports,
        });
        Ok(())
    }

    /// Cambia el precio por período. `has_one = authority` en las cuentas
    /// garantiza que solo la autoridad de la config puede firmarlo (el
    /// equivalente Anchor del onlyOwner de la versión EVM).
    pub fn set_price(ctx: Context<SetPrice>, new_price: u64) -> Result<()> {
        ctx.accounts.config.price_lamports = new_price;
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Cuentas por instrucción
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: solo guardamos su address como destino futuro de los pagos; acá
    /// no se lee ni se escribe nada de esta cuenta.
    pub treasury: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Subscribe<'info> {
    #[account(mut)]
    pub subscriber: Signer<'info>,

    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = treasury)]
    pub config: Account<'info, Config>,

    /// CHECK: `has_one = treasury` en `config` obliga a que esta cuenta sea
    /// exactamente la tesorería registrada — pasar otra wallet acá revierte.
    /// Solo recibe lamports.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,

    // init_if_needed: crea el pase la primera vez, lo reutiliza después.
    // Sin riesgo de re-inicialización hostil: las seeds atan este PDA a la
    // wallet firmante, y los campos que se escriben siempre derivan de ella.
    #[account(
        init_if_needed,
        payer = subscriber,
        space = 8 + Pass::INIT_SPACE,
        seeds = [PASS_SEED, subscriber.key().as_ref()],
        bump
    )]
    pub pass: Account<'info, Pass>,

    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetPrice<'info> {
    pub authority: Signer<'info>,

    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
}

// ---------------------------------------------------------------------------
// Estado (las "filas" que en EVM serían storage del contrato)
// ---------------------------------------------------------------------------

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
    pub treasury: Pubkey,
    pub price_lamports: u64,
    pub period_secs: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Pass {
    pub owner: Pubkey,
    /// Unix timestamp de vencimiento. "¿Está activo?" se responde del lado
    /// del cliente comparando esto contra el reloj — ver README.
    pub expires_at: i64,
    pub bump: u8,
}

// ---------------------------------------------------------------------------
// Eventos y errores
// ---------------------------------------------------------------------------

#[event]
pub struct Subscribed {
    pub owner: Pubkey,
    pub expires_at: i64,
    pub paid: u64,
}

#[error_code]
pub enum AccessPassError {
    #[msg("period_secs debe ser mayor que cero")]
    InvalidPeriod,
    #[msg("overflow al calcular el vencimiento")]
    MathOverflow,
}
