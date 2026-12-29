export function Logo({ dark = false, compact = false }: { dark?: boolean; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-500 font-serif text-lg font-semibold text-white">N</span>
      {!compact && <span className={`text-[15px] font-semibold tracking-tight ${dark ? 'text-white' : 'text-ink'}`}>Nexo Assist</span>}
    </span>
  );
}
