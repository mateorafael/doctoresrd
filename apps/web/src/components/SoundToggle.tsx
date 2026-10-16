import { useSyncExternalStore } from "react";
import { useI18n } from "../i18n/context";
import { isSoundOn, setSoundOn, subscribeSound } from "../utils/retroFx";

/** Small footer switch for the retro UI sounds (persisted in localStorage). */
export function SoundToggle() {
  const { t } = useI18n();
  const on = useSyncExternalStore(subscribeSound, isSoundOn, () => true);
  return (
    <button type="button" className="sound-toggle" aria-pressed={on} onClick={() => setSoundOn(!on)}>
      <span aria-hidden>{on ? "🔊" : "🔇"}</span> {on ? t("soundOn") : t("soundOff")}
    </button>
  );
}
