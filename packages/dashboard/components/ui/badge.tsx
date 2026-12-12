export function Badge({ status }: { status: string }) {
  return (
    <span data-slot="badge" className={"badge " + status}>
      <i />
      {status}
    </span>
  );
}
