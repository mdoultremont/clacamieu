export function Co2Label({ text }: { text: string }) {
  const [before, after] = text.split("₂");
  return after === undefined ? text : <>{before}<sub>2</sub>{after}</>;
}
