import { X } from "lucide-react";

export default function FeatureGuideModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white border border-hair rounded-xl max-w-3xl w-full max-h-[86vh] overflow-y-auto shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 bg-white border-b border-hair px-5 py-3.5 flex items-center justify-between">
          <div>
            <h2 className="text-[15px] font-bold text-slate-900">TapeSight Quick Feature Guide</h2>
            <p className="text-[12px] text-slate-500">Everything you can try right now — no Delta API key required for live market sight or Paper Sim</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close guide"
            className="h-8 w-8 rounded-lg border border-hair hover:bg-slate-100 grid place-items-center text-slate-600"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-5 space-y-5 text-[12.5px] text-slate-700 leading-relaxed">
          {/* 1. How it works */}
          <section className="rounded-lg bg-slate-50 border border-hair p-3.5">
            <div className="font-semibold text-slate-900 mb-1">What TapeSight Does</div>
            <p>
              Automated trading bots normally fire blind market orders regardless of spread spikes, thin books, or flash crashes.
              TapeSight sits between your TradingView webhook / Python bot and Delta Exchange, reads the live L2 order book, and chooses the safest, lowest-cost way to execute in under 1 ms.
            </p>
          </section>

          {/* 2. Try Every Feature */}
          <section>
            <h3 className="font-semibold text-slate-900 text-[13px] mb-2">6 Things to Try Right Here</h3>
            <ol className="space-y-1.5 list-decimal list-inside text-slate-700">
              <li>
                <strong>Test Live Sizing & Pre-Flight Preview:</strong> In <em>Simulate Bot Order</em>, drag <strong>Order Size</strong> from <code>5</code> to <code>400</code> lots or lower <strong>Expected Profit</strong>. Watch the <em>Preview</em> box switch decisions live before clicking Send.
              </li>
              <li>
                <strong>Switch Contracts (Perps & Live Options):</strong> Use the contract dropdown in the header (<code>BTCUSD</code>, <code>ETHUSD</code>, <code>SOLUSD</code>, or the live BTC option <code>C-BTC-...</code>) to inspect live Delta Exchange order books.
              </li>
              <li>
                <strong>Simulate a Flash Crash + Human Override:</strong> Under <em>Test Market Scenarios & Judge Triggers</em>, click <strong>Crash + Toxic Entry</strong>. TapeSight holds the risky entry and lets you choose <strong>Keep Paused</strong> or <strong>Human Override</strong>.
              </li>
              <li>
                <strong>Test the Exit-Safety Rule:</strong> Click <strong>Crash Stop-Loss Exit</strong> (or toggle <strong>Exit</strong> in the Order Ticket). Exits are never blocked, even during severe market stress.
              </li>
              <li>
                <strong>Test Bot Glitches:</strong> Click <strong>Duplicate Webhook</strong> (blocked by Idempotency Guard) or <strong>Stale Feed (2.5s)</strong> (entries fail closed when data is older than 2 seconds).
              </li>
              <li>
                <strong>Verify Proof & ROI:</strong> Open <strong>Savings Ledger</strong> for trade-by-trade alpha, <strong>Benchmark</strong> to run 120-trade walk-forward comparisons, <strong>Delta Impact</strong> for exchange ROI, and <strong>Setup & API</strong> to connect TradingView or Delta Testnet keys.
              </li>
            </ol>
          </section>

          {/* 3. 4 Execution Actions */}
          <section>
            <h3 className="font-semibold text-slate-900 text-[13px] mb-2">The 4 Smart Execution Actions</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-emerald-200 bg-mint-tint p-3">
                <div className="font-semibold text-mint">Smart Maker Limit</div>
                <div className="text-[11.5px] text-slate-700 mt-0.5">
                  Posts a passive <code>post_only</code> order at the best bid/ask to capture maker fees (2.36 bps vs 5.90 bps taker), falling back to market if timeout expires.
                </div>
              </div>
              <div className="rounded-lg border border-sky-200 bg-cyan-tint p-3">
                <div className="font-semibold text-cyan">Auto-Sliced Orders</div>
                <div className="text-[11.5px] text-slate-700 mt-0.5">
                  Splits large orders into 2–3 timed child slices when a single sweep would walk deep into a thin L2 order book.
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-tint p-3">
                <div className="font-semibold text-amber">Instant Market Fill</div>
                <div className="text-[11.5px] text-slate-700 mt-0.5">
                  Crosses the spread immediately when Breakout Momentum alpha decays fast, or whenever an Exit must fill immediately.
                </div>
              </div>
              <div className="rounded-lg border border-red-200 bg-rose-tint p-3">
                <div className="font-semibold text-rose">Protective Pause (Veto)</div>
                <div className="text-[11.5px] text-slate-700 mt-0.5">
                  Holds <strong>new entries only</strong> when crash risk or conformal slippage exceeds your strategy’s edge, awaiting your confirmation.
                </div>
              </div>
            </div>
          </section>

          {/* 4. Modes */}
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-hair p-2.5">
              <div className="font-semibold text-slate-900">Shadow Mode</div>
              <div className="text-[11.5px] text-slate-500 mt-0.5">Computes receipts and logs decisions without simulating or placing fills.</div>
            </div>
            <div className="rounded-lg border border-hair p-2.5">
              <div className="font-semibold text-slate-900">Paper Mode</div>
              <div className="text-[11.5px] text-slate-500 mt-0.5">Uses the queue-depletion simulator against live or replay L2 order books.</div>
            </div>
            <div className="rounded-lg border border-hair p-2.5">
              <div className="font-semibold text-slate-900">Live API Mode</div>
              <div className="text-[11.5px] text-slate-500 mt-0.5">Sends signed REST orders to Delta Testnet/Mainnet after verifying keys in Setup & API.</div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
