# Handoff Fable → Sonnet (pieza #7 Solana, 2026-07-08)

**Estado al momento del handoff:** el programa Rust, la suite de tests TS, el
frontend y el README están ESCRITOS y commiteados (`0853c9b` + este handoff).
Falta todo lo MECÁNICO: build, test, deploy, evidencia real. Este archivo es la
lista exacta. Borralo (git rm) cuando todo esté hecho.

## Contexto del toolchain (ya instalado, no reinstalar)

- Rust: toolchain **stable-x86_64-pc-windows-gnu** es el default (NO msvc — esta
  máquina no tiene Visual Studio Build Tools; el linker es el gcc de WinLibs).
- gcc (WinLibs/mingw64):
  `C:\Users\Cript\AppData\Local\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin`
  → agregarlo al PATH de cada shell que compile Rust.
- Solana CLI 4.0.2 (Agave): `~/.local/share/solana/install/active_release/bin`
  → agregarlo al PATH. Config ya apunta a devnet. Keypair en
  `~/.config/solana/id.json` (address `G6KnJpBMT9NByzPuMoDfBhfinqEoWUqxJaoHzbEpm9iP`,
  **0 SOL** — el airdrop dio rate limit, ver paso 4).
- anchor-cli v1.1.2: al momento del handoff seguía COMPILANDO
  (`cargo install --git https://github.com/coral-xyz/anchor --tag v1.1.2 anchor-cli --locked --force`).
  Verificar con `anchor --version`; si el proceso murió con el reinicio de
  sesión, relanzar ese mismo comando (tarda ~10-20 min).

## Secuencia (en orden, verificando cada paso)

1. **Validar contra scaffold real**: `anchor init scratch-check` en un dir
   temporal y diffear su `Anchor.toml` / `Cargo.toml`s / `package.json` /
   `tsconfig.json` contra los nuestros. El programa y los tests los escribió
   Fable contra anchor-lang 1.1.2 **sin haber compilado nunca** — si la API
   real difiere (p.ej. `accountsPartial` renombrado, features de Cargo.toml,
   versiones de deps de test), ajustar LO NUESTRO al scaffold, no al revés.
   Borrar el scaffold después.
2. **Instalar deps de test**: `yarn install` (o `npm install` y ajustar el
   script `test` de Anchor.toml si no hay yarn) en la raíz.
3. **Build + keys sync**: `anchor build` → `anchor keys sync` → `anchor build`
   de nuevo. Esto reemplaza el placeholder `Fg6Pa...` en lib.rs y Anchor.toml
   por el program id real. Commit aparte para ese cambio.
   - Gotcha esperable en Windows nativo: `anchor build` usa `cargo build-sbf`
     (viene con Agave). Si falla por PATH, correr desde una shell con los 3
     PATHs de arriba. Si falla por otra cosa, leer el error real antes de
     tocar nada.
4. **SOL de devnet**: reintentar `solana airdrop 2` (rate limit va y viene).
   Si sigue fallando, faucet web https://faucet.solana.com (necesita GitHub
   sign-in → pedírselo a Guille, hasta 5 SOL/día). Un deploy de programa
   Anchor cuesta ~2-3 SOL de devnet.
5. **`anchor test`**: los 8 tests contra validator local (no necesita SOL de
   devnet). `solana-test-validator` también viene con Agave. Arreglar lo que
   falle (errores de compilación/typos míos = arreglar directo; si un test
   revela un error de DISEÑO, parar y contárselo a Guille).
6. **Deploy real**: `anchor deploy --provider.cluster devnet`. Verificar el
   program id en https://explorer.solana.com/?cluster=devnet.
7. **Suscripción real de prueba**: con el mismo keypair, un script TS corto
   (o `anchor run`) que llame `initialize` (precio bajo, ej. 0.01 SOL,
   período 30 días, treasury = el propio deployer) y luego `subscribe`.
   Guardar las DOS firmas de tx — son la evidencia citable.
8. **IDL al frontend**: `cp target/idl/access_pass.json frontend/src/idl/` →
   `cd frontend && npm install && npm run build` (smoke: `npm run dev` y ver
   que carga). OJO memoria `feedback_nextjs_windows_build`: eso era Next.js;
   Vite en esta máquina funciona (la dApp de botpass es Vite).
9. **README**: reemplazar el comentario HTML `<!-- Program id + tx real... -->`
   por la sección real con program id + link al explorer + firmas de las tx
   de initialize/subscribe.
10. **Publicar**: repo público `guillemustafa-ux/solana-access-pass` con gh
    CLI (mismo patrón que botpass). Antes del push: revisar que no haya
    secretos (no debería — el keypair vive fuera del repo).
11. **Memoria**: actualizar `project_solidity_strategy.md` (Track B: de "NO
    empezado" a "pieza #7 shippeada" con evidencia) + crear
    `project_solana_access_pass.md` + línea en MEMORY.md. Registrar también
    las lecciones del toolchain Windows (rustup GNU + WinLibs, dónde vive
    cada PATH) en una memoria feedback nueva o en la de foundry-windows.
12. Deploy del frontend a Vercel (opcional, si Guille quiere): mismo patrón
    botpass — `npx vercel --prod` DESDE frontend/, borrar `.vercel` si hereda
    un proyecto viejo.

## Decisiones de diseño ya tomadas (no re-litigar)

- El pase NO es NFT (eso ya existe en la versión EVM; acá es PDA por wallet).
- `subscribe` unifica suscribir+renovar; extiende desde `expires_at` si está
  vigente (`max(expires_at, now) + period`).
- `is_active` es del lado del cliente (no hay views en Solana) — está
  explicado en el README y es parte de la narrativa, no un faltante.
- Tests de expiración: aritméticos a propósito (sin clock-warp); LiteSVM
  quedó documentado como next step, no lo agregues ahora.
- Sin tiers/referidos/frontend elaborado. La pieza es chica a propósito.
