import { useState } from "react";
import FeatureGuideModal from "./components/FeatureGuideModal";
import HeaderBar, { type TabKey } from "./components/HeaderBar";
import TabBenchmark from "./components/TabBenchmark";
import TabDeltaImpact from "./components/TabDeltaImpact";
import TabLiveTerminal from "./components/TabLiveTerminal";
import TabSavingsLedger from "./components/TabSavingsLedger";
import TabSetupWizard from "./components/TabSetupWizard";
import { useLiveStream } from "./hooks/useLiveStream";

export default function App() {
  const stream = useLiveStream();
  const [tab, setTab] = useState<TabKey>("live");
  const [guideOpen, setGuideOpen] = useState(false);
  return (
    <div className="min-h-screen bg-canvas text-slate-900 flex flex-col">
      <HeaderBar tick={stream.tick} connected={stream.connected} tab={tab} setTab={setTab} onOpenGuide={() => setGuideOpen(true)} />
      <main className="flex-1">
        {tab === "live" && <TabLiveTerminal stream={stream} />}
        {tab === "ledger" && <TabSavingsLedger />}
        {tab === "bench" && <TabBenchmark />}
        {tab === "impact" && <TabDeltaImpact tick={stream.tick} />}
        {tab === "setup" && <TabSetupWizard tick={stream.tick} onReceipt={stream.upsertReceipt} />}
      </main>
      <FeatureGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}
