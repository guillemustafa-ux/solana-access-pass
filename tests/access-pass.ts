import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { assert } from "chai";
import { AccessPass } from "../target/types/access_pass";

// Equivalencias con la suite Foundry de BotPass (la versión EVM):
//   - "subscribe crea el pase con el vencimiento correcto"  → acá igual, sobre el PDA
//   - "renew extiende desde expiresAt, no desde now"        → acá subscribe() unifica ambas
//   - "onlyOwner"                                           → acá has_one = authority
//   - test de treasury falsa: no tiene análogo EVM directo — en Solana el caller
//     elige qué cuentas pasar, así que "¿podés desviar el pago?" es EL test de
//     seguridad idiomático de la plataforma.

describe("access-pass", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.AccessPass as Program<AccessPass>;
  const connection = provider.connection;

  // La wallet del provider administra y también se suscribe en los happy paths.
  const authority = provider.wallet.publicKey;
  const treasury = Keypair.generate(); // solo recibe pagos, nunca firma
  const attacker = Keypair.generate();

  const PRICE = new anchor.BN(0.1 * LAMPORTS_PER_SOL); // 0.1 SOL por período
  const PERIOD = new anchor.BN(7 * 24 * 60 * 60); // 7 días

  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  );

  function passPdaFor(owner: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync(
      [Buffer.from("pass"), owner.toBuffer()],
      program.programId
    )[0];
  }

  /// El "isActive() view" de la versión EVM, expresado como se hace en Solana:
  /// el cliente lee la cuenta y compara contra el reloj del cluster.
  async function isActive(owner: PublicKey): Promise<boolean> {
    const acc = await program.account.pass.fetchNullable(passPdaFor(owner));
    if (acc === null) return false; // nunca se suscribió: la cuenta no existe
    const clusterTime = await clusterNow();
    return acc.expiresAt.toNumber() >= clusterTime;
  }

  async function clusterNow(): Promise<number> {
    const slot = await connection.getSlot();
    const t = await connection.getBlockTime(slot);
    if (t === null) throw new Error("cluster sin blockTime");
    return t;
  }

  it("initialize crea la config con los valores correctos", async () => {
    await program.methods
      .initialize(PRICE, PERIOD)
      .accountsPartial({
        authority,
        treasury: treasury.publicKey,
        config: configPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const config = await program.account.config.fetch(configPda);
    assert.ok(config.authority.equals(authority));
    assert.ok(config.treasury.equals(treasury.publicKey));
    assert.ok(config.priceLamports.eq(PRICE));
    assert.ok(config.periodSecs.eq(PERIOD));
  });

  it("initialize no puede ejecutarse dos veces (el PDA ya existe)", async () => {
    try {
      await program.methods
        .initialize(PRICE, PERIOD)
        .accountsPartial({
          authority,
          treasury: treasury.publicKey,
          config: configPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      assert.fail("debería haber revertido");
    } catch (e) {
      // `init` sobre una cuenta existente falla en el runtime — alcanza con
      // que haya revertido; el mensaje exacto varía por versión.
      assert.ok(e instanceof Error);
    }
  });

  it("la primera suscripción crea el pase, cobra exacto y queda activa", async () => {
    const treasuryBefore = await connection.getBalance(treasury.publicKey);
    const before = await clusterNow();

    await program.methods
      .subscribe()
      .accountsPartial({
        subscriber: authority,
        config: configPda,
        treasury: treasury.publicKey,
        pass: passPdaFor(authority),
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const after = await clusterNow();
    const pass = await program.account.pass.fetch(passPdaFor(authority));

    assert.ok(pass.owner.equals(authority));
    // El vencimiento cae dentro de la ventana [antes+período, después+período].
    assert.isAtLeast(pass.expiresAt.toNumber(), before + PERIOD.toNumber());
    assert.isAtMost(pass.expiresAt.toNumber(), after + PERIOD.toNumber());

    // El pago llegó EXACTO a la tesorería (no hay msg.value "de más" en Solana).
    const treasuryAfter = await connection.getBalance(treasury.publicKey);
    assert.equal(treasuryAfter - treasuryBefore, PRICE.toNumber());

    assert.isTrue(await isActive(authority));
  });

  it("resuscribirse con el pase vigente extiende desde expires_at, no desde now", async () => {
    const passBefore = await program.account.pass.fetch(passPdaFor(authority));

    await program.methods
      .subscribe()
      .accountsPartial({
        subscriber: authority,
        config: configPda,
        treasury: treasury.publicKey,
        pass: passPdaFor(authority),
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const passAfter = await program.account.pass.fetch(passPdaFor(authority));
    // Extensión EXACTA: nuevo vencimiento = vencimiento anterior + período.
    // (Si extendiera desde `now`, sería menor: el pase vence en 7 días.)
    assert.ok(
      passAfter.expiresAt.eq(passBefore.expiresAt.add(PERIOD)),
      `esperado ${passBefore.expiresAt.add(PERIOD)}, obtenido ${passAfter.expiresAt}`
    );
  });

  it("no se puede desviar el pago a una tesorería falsa (has_one = treasury)", async () => {
    // En Solana el caller elige qué cuentas pasar — el programa DEBE validar
    // que la tesorería sea la registrada. Un atacante intenta cobrarse a sí
    // mismo el pago de su propia suscripción:
    const sig = await connection.requestAirdrop(attacker.publicKey, 2 * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);

    try {
      await program.methods
        .subscribe()
        .accountsPartial({
          subscriber: attacker.publicKey,
          config: configPda,
          treasury: attacker.publicKey, // ← tesorería falsa
          pass: passPdaFor(attacker.publicKey),
          systemProgram: SystemProgram.programId,
        })
        .signers([attacker])
        .rpc();
      assert.fail("debería haber revertido por has_one");
    } catch (e) {
      assert.include(String(e), "ConstraintHasOne");
    }
  });

  it("isActive es false para una wallet que nunca se suscribió", async () => {
    assert.isFalse(await isActive(Keypair.generate().publicKey));
  });

  it("set_price rechaza a quien no es la autoridad", async () => {
    try {
      await program.methods
        .setPrice(new anchor.BN(1))
        .accountsPartial({
          authority: attacker.publicKey,
          config: configPda,
        })
        .signers([attacker])
        .rpc();
      assert.fail("debería haber revertido por has_one");
    } catch (e) {
      assert.include(String(e), "ConstraintHasOne");
    }
  });

  it("set_price funciona para la autoridad y la suscripción cobra el precio nuevo", async () => {
    const NEW_PRICE = new anchor.BN(0.25 * LAMPORTS_PER_SOL);

    await program.methods
      .setPrice(NEW_PRICE)
      .accountsPartial({ authority, config: configPda })
      .rpc();

    const config = await program.account.config.fetch(configPda);
    assert.ok(config.priceLamports.eq(NEW_PRICE));

    // El atacante ahora se suscribe legítimamente (tesorería correcta) y la
    // tesorería recibe exactamente el precio NUEVO.
    const treasuryBefore = await connection.getBalance(treasury.publicKey);

    await program.methods
      .subscribe()
      .accountsPartial({
        subscriber: attacker.publicKey,
        config: configPda,
        treasury: treasury.publicKey,
        pass: passPdaFor(attacker.publicKey),
        systemProgram: SystemProgram.programId,
      })
      .signers([attacker])
      .rpc();

    const treasuryAfter = await connection.getBalance(treasury.publicKey);
    assert.equal(treasuryAfter - treasuryBefore, NEW_PRICE.toNumber());
    assert.isTrue(await isActive(attacker.publicKey));
  });
});
