/**
 * 中控台分類圖示。要加新圖示就在 ICONS 加一組 path，
 * 然後在 src/lib/hub.ts 的分類設定裡用它的 key。
 *
 * 全部用 stroke + currentColor，顏色由外層 className 決定。
 */

const ICONS: Record<string, React.ReactNode> = {
  megaphone: (
    <>
      <path d="M3 11v2a1 1 0 0 0 1 1h2l4 4V6L6 10H4a1 1 0 0 0-1 1Z" />
      <path d="M14 8a4 4 0 0 1 0 8" />
      <path d="M17.5 5a8 8 0 0 1 0 14" />
    </>
  ),
  bag: (
    <>
      <path d="M4 8h16l-1.2 11a2 2 0 0 1-2 1.8H7.2a2 2 0 0 1-2-1.8L4 8Z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="m7 15 3.5-4 3 2.5L20 7" />
    </>
  ),
  building: (
    <>
      <path d="M4 21V6a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v15" />
      <path d="M14 10h5a1 1 0 0 1 1 1v10" />
      <path d="M7 9h3M7 13h3M7 17h3M17 14h1M17 17h1" />
      <path d="M2 21h20" />
    </>
  ),
  code: (
    <>
      <path d="m8 17-5-5 5-5" />
      <path d="m16 7 5 5-5 5" />
      <path d="m13 4-2 16" />
    </>
  ),
};

export default function HubIcon({
  name,
  className = "",
}: {
  name: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {ICONS[name] ?? ICONS.chart}
    </svg>
  );
}
