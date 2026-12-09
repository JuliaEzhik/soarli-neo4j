import { useSoarli } from "../state/SoarliProvider.tsx";

/** Header pill: is Gemini Nano ready, and are we online? */
export function AIStatus() {
  const { device, downloadProgress, enableDevice, online } = useSoarli();
  const nano =
    device === "available"
      ? { cls: "is-ok", text: "Gemini Nano ready" }
      : device === "downloading" || (downloadProgress != null && downloadProgress < 1)
        ? { cls: "is-wait", text: `Downloading Nano${downloadProgress != null ? ` ${Math.round(downloadProgress * 100)}%` : "…"}` }
        : device === "downloadable"
          ? { cls: "is-wait", text: "Enable Gemini Nano" }
          : { cls: "is-off", text: "Local rules (no Nano)" };
  return (
    <div className="jw-status">
      <button type="button" className={`jw-pill ${nano.cls}`} onClick={enableDevice} title="On-device model status">
        {nano.text}
      </button>
      <span className={`jw-pill ${online ? "is-ok" : "is-off"}`} title={online ? "Cloud features available" : "Offline: parsing, fit and dealbreakers still work"}>
        {online ? "Online" : "Offline · local only"}
      </span>
    </div>
  );
}
