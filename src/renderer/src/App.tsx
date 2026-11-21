import { useState } from "react";
import { SettingsScreen } from "./settings/SettingsScreen";
import { useAppState } from "./use-app-state";
import { WeekPage } from "./week/WeekPage";

export function App() {
  const { state, notice, dismissNotice } = useAppState();
  const [screen, setScreen] = useState<"week" | "settings">("week");
  if (!state) return null;
  if (screen === "settings")
    return <SettingsScreen state={state} onBack={() => setScreen("week")} />;
  return (
    <WeekPage
      state={state}
      notice={notice}
      onDismissNotice={dismissNotice}
      onSettings={() => setScreen("settings")}
    />
  );
}
