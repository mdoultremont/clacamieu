import { locale, messages } from "../i18n";

export function staleImage(received: number | null, language: string) {
  if (received === null) return null;
  const time = new Intl.DateTimeFormat(locale(language), {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(received);
  return (
    <span role="status" className="whitespace-normal">
      {messages(language).staleImage(time)}
    </span>
  );
}
