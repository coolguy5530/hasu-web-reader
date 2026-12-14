import { House } from "lucide-react";

/** Back to the home screen (src/Home.tsx), like the game's footer Home button. */
export function HomeLink({ className = "", size = 16, onClick }: { className?: string; size?: number; onClick?: (e: React.MouseEvent) => void }) {
  return (
    <a href={import.meta.env.BASE_URL} onClick={onClick} className={`flex shrink-0 items-center justify-center ${className}`} aria-label="Home" title="Home">
      <House size={size} />
    </a>
  );
}
