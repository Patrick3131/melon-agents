import styles from "./agent-mark.module.css";

export function AgentMark({ name }: { name: string }) {
  const words = name.trim().split(/\s+/);
  const initials = /^[A-Z]{2}$/.test(words[0])
    ? words[0]
    : words.slice(0, 2).map(word => Array.from(word)[0]).join("").toUpperCase();
  const tone = Array.from(name).reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 0) % 5;
  return <span aria-hidden="true" className={styles.mark} data-tone={tone}>{initials || "·"}</span>;
}
