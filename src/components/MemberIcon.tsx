/**
 * A member's icon as the game's CommonCharaIcon draws it: a white back, the face icon masked to the circle and a
 * frame in her colour, all on one element's round edge (separate circles stacked on top of each other
 * anti-alias their edges separately, leaving a light seam round the face). frame: the ring's width and size the
 * icon's outer width, in pixels. The live viewer's camera dial (CameraDial.tsx) and the front page's story terms
 * (home/story.tsx) use it.
 */
export function MemberIcon({ src, srcSet, size, color, frame }: { src: string; srcSet: string; size: number; color: string; frame: number }) {
  return (
    <span className="block h-full w-full overflow-hidden rounded-full bg-white" style={{ border: `${frame}px solid ${color}` }}>
      {/* srcSet: copies already shrunk with Lanczos, so the browser picks one near the drawn size instead of
          shrinking the 256 px icon itself (its filtering speckles the line art: hair, lashes) */}
      <img src={src} srcSet={srcSet} sizes={`${size - 2 * frame}px`} alt="" className="h-full w-full object-cover" draggable={false} />
    </span>
  );
}
