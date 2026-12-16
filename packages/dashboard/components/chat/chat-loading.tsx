export function ChatLoading({ children, inline = false }: {
  children: string;
  inline?: boolean;
}) {
  return (
    <span role="status" className={inline ? "chat-progress" : "chat-loading"}>
      <span className="melon-mark" aria-hidden="true" />
      {children}
    </span>
  );
}
