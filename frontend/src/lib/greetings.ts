export type DayPeriod = "morning" | "afternoon" | "evening" | "late_night";

export const GREETING_PHRASES: Record<DayPeriod, readonly string[]> = {
  morning: [
    "Comece leve. Comece claro.",
    "Grandes ideias nascem no primeiro foco.",
    "Um bom registro hoje poupa horas amanhã.",
    "Ouça com atenção, capture o essencial.",
    "Clareza no começo define o ritmo do dia.",
    "Transforme conversas em próximos passos.",
    "Foco no que importa. O resto pode esperar.",
    "Cada palavra importante merece ficar segura.",
    "Um passo firme vale mais que dez planos soltos.",
    "Mente presente, notas precisas.",
    "Comece registrando. Decida com calma depois.",
    "Seu dia começa mais organizado daqui.",
  ],
  afternoon: [
    "Mantenha o ritmo. O essencial já está em movimento.",
    "Menos ruído, mais decisões claras.",
    "Capture agora, refine depois.",
    "Produtividade de verdade é clareza, não pressa.",
    "Cada reunião bem registrada vira resultado.",
    "Siga firme — o melhor do dia ainda cabe aqui.",
    "Ideias boas passam rápido. Guarde as suas.",
    "Foco curto, entrega forte.",
    "Organize o meio do caminho para fechar bem.",
    "Deixe a memória livre para criar.",
    "Um detalhe bem anotado muda o desfecho.",
    "Constância vence intensidade.",
  ],
  evening: [
    "Feche o dia com tudo organizado.",
    "Registre agora e descanse com a mente leve.",
    "Boas ideias também chegam no fim do expediente.",
    "Transforme o que foi dito hoje em clareza.",
    "Salve o essencial e desconecte em paz.",
    "O resumo de hoje prepara um amanhã mais calmo.",
    "Conclua o importante sem carregar peso extra.",
    "Noite produtiva, cabeça tranquila.",
    "Cada síntese feita hoje economiza energia amanhã.",
    "Guarde os insights antes que o dia termine.",
    "Finalizar bem também é avançar.",
    "Organize o que importa e aproveite o descanso.",
  ],
  late_night: [
    "Silêncio lá fora, clareza aqui dentro.",
    "Ideias da madrugada merecem registro imediato.",
    "Capture o insight e volte a descansar.",
    "Foco tranquilo rende em dobro.",
    "Pouco ruído, máxima nitidez.",
    "Guarde esse pensamento antes que ele escape.",
    "No silêncio, o essencial aparece mais fácil.",
    "Anote rápido, revise com calma amanhã.",
    "Cada detalhe salvo agora fica seguro para depois.",
    "Mente criativa não tem hora — nós guardamos por você.",
    "Registre sem esforço, continue no seu ritmo.",
    "Tudo o que surge agora fica organizado para o dia.",
  ],
};

export function getDayPeriod(hour: number): DayPeriod {
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  if (hour >= 18 && hour <= 23) return "evening";
  return "late_night";
}

export function getGreetingLabel(period: DayPeriod): string {
  switch (period) {
    case "morning":
      return "Bom dia";
    case "afternoon":
      return "Boa tarde";
    case "evening":
      return "Boa noite";
    case "late_night":
      return "Boa madrugada";
  }
}

export function pickGreetingPhrase(period: DayPeriod, seed: number): string {
  const list = GREETING_PHRASES[period];
  const idx = Math.abs(Math.trunc(seed)) % list.length;
  return list[idx];
}

const SESSION_SEED_KEY = "hinoter_greeting_seed";

export function getSessionGreetingSeed(): number {
  if (typeof window === "undefined") return 0;
  try {
    const existing = sessionStorage.getItem(SESSION_SEED_KEY);
    if (existing !== null) {
      const parsed = Number(existing);
      if (Number.isFinite(parsed)) return parsed;
    }
    const seed = Math.floor(Math.random() * 10_000);
    sessionStorage.setItem(SESSION_SEED_KEY, String(seed));
    return seed;
  } catch {
    return new Date().getMinutes();
  }
}
