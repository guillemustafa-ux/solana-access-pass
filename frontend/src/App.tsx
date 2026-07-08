import { useCallback, useEffect, useState } from "react";
import { useAnchorWallet, useConnection } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { fetchPass, getProgram, isActive, subscribe, PROGRAM_ID, type PassAccount } from "./lib/anchor";

function fmtRemaining(secs: number): string {
  if (secs <= 0) return "vencido";
  const d = Math.floor(secs / 86400);
  const h = Math.floor((secs % 86400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export default function App() {
  const { connection } = useConnection();
  const wallet = useAnchorWallet();

  const [pass, setPass] = useState<PassAccount | null>(null);
  const [loading, setLoading] = useState(false);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const nowSecs = Math.floor(Date.now() / 1000);
  const active = isActive(pass, nowSecs);

  const refresh = useCallback(async () => {
    if (!wallet) {
      setPass(null);
      return;
    }
    try {
      const program = getProgram(connection, wallet);
      setPass(await fetchPass(program, wallet.publicKey));
    } catch (e) {
      setError(String(e));
    }
  }, [connection, wallet]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function onSubscribe() {
    if (!wallet) return;
    setLoading(true);
    setError(null);
    setTxSig(null);
    try {
      const program = getProgram(connection, wallet);
      const sig = await subscribe(program, wallet.publicKey);
      setTxSig(sig);
      await refresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="page">
      <header className="header">
        <div className="brand">
          <span className="title">AccessPass</span>
          <span className="badge">devnet</span>
        </div>
        <WalletMultiButton />
      </header>

      <main className="main">
        <div className="hero">
          <h1>Suscripción on-chain, en Solana</h1>
          <p>
            Pagás SOL → tu PDA guarda el vencimiento → el candado se abre. Tu
            bot lee la cuenta <code>Pass</code> y compara{" "}
            <code>expires_at</code> con el reloj. El mismo producto que{" "}
            <a href="https://github.com/guillemustafa-ux/botpass" target="_blank" rel="noopener noreferrer">
              BotPass en Ethereum
            </a>
            , en el idioma nativo de Solana.
          </p>
        </div>

        <div className="card">
          {!wallet ? (
            <p className="muted">Conectá una wallet (Phantom/Solflare en devnet) para ver tu pase.</p>
          ) : (
            <>
              <div className="row">
                <span className="label">Estado</span>
                <span className={active ? "status active" : "status inactive"}>
                  {pass === null ? "sin pase" : active ? "activo" : "vencido"}
                </span>
              </div>
              {pass !== null && (
                <div className="row">
                  <span className="label">Vence</span>
                  <span>
                    {new Date(pass.expiresAt.toNumber() * 1000).toLocaleString()}{" "}
                    <span className="muted">({fmtRemaining(pass.expiresAt.toNumber() - nowSecs)})</span>
                  </span>
                </div>
              )}
              <button className="btn" onClick={onSubscribe} disabled={loading}>
                {loading ? "Enviando…" : pass === null ? "Suscribirme" : "Renovar"}
              </button>
              {txSig && (
                <a
                  className="txlink"
                  href={`https://explorer.solana.com/tx/${txSig}?cluster=devnet`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ver transacción →
                </a>
              )}
              {error && <p className="error">{error}</p>}
            </>
          )}
        </div>
      </main>

      <footer className="footer">
        <a
          href={`https://explorer.solana.com/address/${PROGRAM_ID.toBase58()}?cluster=devnet`}
          target="_blank"
          rel="noopener noreferrer"
        >
          Programa en devnet →
        </a>
        <span className="sep">|</span>
        <span>AccessPass — programa educativo con Anchor (pieza Solana del portfolio cross-chain)</span>
      </footer>
    </div>
  );
}
