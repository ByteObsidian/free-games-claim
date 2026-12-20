const ICON_PATHS = {
  warning: 'M8 2.2 14.6 13.6H1.4L8 2.2ZM8 6.4v3.3M8 11.7v.1',
  close: 'M4 4l8 8M12 4l-8 8',
  info: 'M8 1.7a6.3 6.3 0 1 0 0 12.6A6.3 6.3 0 0 0 8 1.7ZM8 7.2v4M8 4.8v.1',
  check: 'M3.3 8.4 6.5 11.6 12.8 4.8',
  refresh: 'M13.5 8a5.5 5.5 0 1 1-1.6-3.9M13.5 2.5v2.8h-2.8',
  download: 'M8 2.5v7.5M5 7.5 8 10.5l3-3M3 13h10',
  external: 'M9.5 2.5h4v4M13.5 2.5l-6 6M7 3.5H3.5v9h9V9',
  search: 'M7.2 12a4.8 4.8 0 1 0 0-9.6 4.8 4.8 0 0 0 0 9.6ZM10.8 10.8 13.8 13.8',
  clock: 'M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8ZM8 4.5V8l2.5 1.5',
} as const;

export type IconName = keyof typeof ICON_PATHS;

export function VectorIcon({
  name,
  size = 13,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={ICON_PATHS[name]} />
    </svg>
  );
}
