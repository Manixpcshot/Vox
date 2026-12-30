import type { MotifId } from "../theme";
import Motif from "./Motif";

/**
 * Background stack: three very soft light pools for the glass to refract, the
 * theme's single ornament, a vignette and a whisper of grain.
 */
export default function Background({ motif }: { motif: MotifId }) {
  return (
    <div className="bg" aria-hidden="true">
      <div className="bg-blob b1" />
      <div className="bg-blob b2" />
      <div className="bg-blob b3" />
      <Motif id={motif} />
      <div className="vignette" />
      <div className="grain" />
    </div>
  );
}
