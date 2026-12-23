/** Local synthetic pace examples for the landing hero. No network, no PII. */

export type HeroGaugeScenarioId = "calm" | "tight" | "over";

export interface HeroGaugeScenario {
	id: HeroGaugeScenarioId;
	label: string;
	remaining: number;
	perDay: number;
	spent: number;
	elapsed: number;
	projection: string;
}

export const HERO_GAUGE_SCENARIOS: readonly HeroGaugeScenario[] = [
	{
		id: "calm",
		label: "En ritmo",
		remaining: 780_000,
		perDay: 42_000,
		spent: 0.35,
		elapsed: 0.5,
		projection: "A este ritmo cierras el ciclo con holgura.",
	},
	{
		id: "tight",
		label: "Ajustado",
		remaining: 390_000,
		perDay: 21_000,
		spent: 0.675,
		elapsed: 0.58,
		projection: "Vas cerca del ritmo del ciclo; mira los próximos días.",
	},
	{
		id: "over",
		label: "Vas rápido",
		remaining: 145_000,
		perDay: 8_000,
		spent: 0.88,
		elapsed: 0.58,
		projection: "A este ritmo el ciclo cierra justo. Baja el gasto diario.",
	},
];

export const DEFAULT_HERO_GAUGE_SCENARIO: HeroGaugeScenarioId = "calm";

export const formatHeroClp = (amount: number) =>
	new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 }).format(amount);
