import { AnchorProvider, BN, Program, type Idl } from "@coral-xyz/anchor";
import type { AnchorWallet } from "@solana/wallet-adapter-react";
import { Connection, PublicKey, SystemProgram } from "@solana/web3.js";

// El IDL lo genera `anchor build` en target/idl/access_pass.json; se copia acá
// (ver README). Incluye el program id real en su campo "address".
import idl from "../idl/access_pass.json";

export interface PassAccount {
  owner: PublicKey;
  expiresAt: BN;
  bump: number;
}

export const PROGRAM_ID = new PublicKey((idl as { address: string }).address);

export function passPdaFor(owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from("pass"), owner.toBuffer()],
    PROGRAM_ID
  )[0];
}

export function configPda(): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID)[0];
}

export function getProgram(connection: Connection, wallet: AnchorWallet): Program {
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
  });
  return new Program(idl as Idl, provider);
}

/// La "view function" isActive de la versión EVM, del lado del cliente:
/// leer la cuenta y comparar contra el reloj. Devuelve null si nunca se suscribió.
export async function fetchPass(
  program: Program,
  owner: PublicKey
): Promise<PassAccount | null> {
  const acc = await (program.account as Record<string, { fetchNullable(pk: PublicKey): Promise<unknown> }>)
    .pass.fetchNullable(passPdaFor(owner));
  return acc as PassAccount | null;
}

export function isActive(pass: PassAccount | null, nowSecs: number): boolean {
  return pass !== null && pass.expiresAt.toNumber() >= nowSecs;
}

export async function subscribe(program: Program, subscriber: PublicKey): Promise<string> {
  const cfg = configPda();
  const config = (await (program.account as Record<string, { fetch(pk: PublicKey): Promise<{ treasury: PublicKey }> }>)
    .config.fetch(cfg));
  return program.methods
    .subscribe()
    .accountsPartial({
      subscriber,
      config: cfg,
      treasury: config.treasury,
      pass: passPdaFor(subscriber),
      systemProgram: SystemProgram.programId,
    })
    .rpc();
}
