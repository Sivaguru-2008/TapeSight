import { useState } from "react";
import HeaderBar, { type TabKey } from "./components/HeaderBar";
import TabBenchmark from "./components/TabBenchmark";
import TabLiveTerminal from "./components/TabLiveTerminal";
import TabSavingsLedger from "./components/TabSavingsLedger";
import TabSetupWizard from "./components/TabSetupWizard";
import { useLiveStream } from "./hooks/useLiveStream";

export default function App() {
  const stream = useLiveStream();
  const [tab, setTab] = useState<TabKey>("live");
  return (
    <div className="min-h-full bg-canvas text-slate-200">
      <HeaderBar tick={stream.tick} connected={stream.connected} tab={tab} setTab={setTab} />
      {tab === "live" && <TabLiveTerminal stream={stream} />}
      {tab === "ledger" && <TabSavingsLedger />}
      {tab === "bench" && <TabBenchmark />}
      {tab === "setup" && <TabSetupWizard tick={stream.tick} />}
    </div>
  );
}
