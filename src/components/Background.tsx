/**
 * Animated aurora background: three slowly drifting blurred blobs plus a very
 * light grain layer, so glass panels have something to refract.
 */
export default function Background() {
  return (
    <div className="bg" aria-hidden="true">
      <div className="bg-blob b1" />
      <div className="bg-blob b2" />
      <div className="bg-blob b3" />
      <div className="grain" />
    </div>
  );
}
