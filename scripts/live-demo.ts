// Script de evidencia real: initialize() + subscribe() contra devnet, con SOL
// real de testnet. No es parte de la suite de tests (esa corre contra un
// validator local); esto es la demo en vivo — mismo espíritu que los scripts
// forge de las piezas EVM del portfolio.
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import * as fs from "fs";
import idl from "../target/idl/access_pass.json";

async function main() {
  const connection = new Connection("https://api.devnet.solana.com", "confirmed");

  const secret = JSON.parse(fs.readFileSync(`${process.env.USERPROFILE}/.config/solana/id.json`, "utf-8"));
  const deployer = Keypair.fromSecretKey(new Uint8Array(secret));
  const wallet = new anchor.Wallet(deployer);
  const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });
  anchor.setProvider(provider);

  const program = new anchor.Program(idl as anchor.Idl, provider);
  const programId = program.programId;

  const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
  const [passPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("pass"), deployer.publicKey.toBuffer()],
    programId
  );

  console.log("Program ID:", programId.toBase58());
  console.log("Deployer:  ", deployer.publicKey.toBase58());
  console.log("Config PDA:", configPda.toBase58());
  console.log("Pass PDA:  ", passPda.toBase58());

  const PRICE = new anchor.BN(0.01 * LAMPORTS_PER_SOL); // 0.01 SOL por período
  const PERIOD = new anchor.BN(30 * 24 * 60 * 60); // 30 días

  const existing = await connection.getAccountInfo(configPda);
  if (existing === null) {
    const sig = await program.methods
      .initialize(PRICE, PERIOD)
      .accountsPartial({
        authority: deployer.publicKey,
        treasury: deployer.publicKey, // demo: la tesorería es el propio deployer
        config: configPda,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
    console.log("\ninitialize() tx:", sig);
  } else {
    console.log("\nconfig ya existía, salteo initialize()");
  }

  const treasuryBefore = await connection.getBalance(deployer.publicKey);
  const subSig = await program.methods
    .subscribe()
    .accountsPartial({
      subscriber: deployer.publicKey,
      config: configPda,
      treasury: deployer.publicKey,
      pass: passPda,
      systemProgram: SystemProgram.programId,
    })
    .rpc();
  console.log("subscribe() tx: ", subSig);

  const pass = await (program.account as Record<string, { fetch(pk: PublicKey): Promise<{ expiresAt: anchor.BN; owner: PublicKey }> }>)
    .pass.fetch(passPda);
  console.log("\nPass.owner:     ", pass.owner.toBase58());
  console.log("Pass.expiresAt: ", pass.expiresAt.toNumber(), new Date(pass.expiresAt.toNumber() * 1000).toISOString());

  console.log(`\nExplorer program:  https://explorer.solana.com/address/${programId.toBase58()}?cluster=devnet`);
  console.log(`Explorer subscribe: https://explorer.solana.com/tx/${subSig}?cluster=devnet`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
