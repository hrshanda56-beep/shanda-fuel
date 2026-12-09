/** A small line under a page title saying whose figures these are: "Showing All stations". */
export function ScopeChip({ label }: { label: string }) {
  return (
    <p className="scope-chip">
      <span>Showing</span> <strong>{label}</strong>
    </p>
  );
}
