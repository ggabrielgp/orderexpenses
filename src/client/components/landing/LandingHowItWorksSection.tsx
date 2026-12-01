import type { ReactElement } from "react";
import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-how-faq.css";

interface Step {
	number: string;
	title: string;
	description: string;
	Visual: () => ReactElement;
}

/** Step 01: read-only Gmail access, limited to the supported bank. */
function ConnectVisual() {
	return (
		<div className="landing-step-visual" aria-hidden="true">
			<div className="landing-step-connect">
				<span className="landing-step-source">Gmail</span>
				<span className="landing-step-arrow">→</span>
				<span className="landing-step-chip">Solo lectura</span>
			</div>
			<p className="landing-step-bank"><i>BCh</i>Banco de Chile · disponible hoy</p>
		</div>
	);
}

/** Step 02: the three cycle options, the first one selected. */
function CycleVisual() {
	return (
		<div className="landing-step-visual" aria-hidden="true">
			<div className="landing-step-options">
				<span className="is-selected">Desde mi día de pago</span>
				<span>Mes calendario</span>
				<span>Otro rango</span>
			</div>
			<p className="landing-step-lock">
				<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 9V7a5 5 0 0 1 10 0v2M4 9h12v8H4z" /></svg>
				Tu ingreso queda en tu navegador
			</p>
		</div>
	);
}

const RULES = [
	{ match: "UBER", category: "Transporte", color: "var(--cat-3)" },
	{ match: "LIDER", category: "Supermercado", color: "var(--cat-1)" },
	{ match: "NETFLIX", category: "Suscripciones", color: "var(--cat-2)" },
];

/** Step 03: each receipt is classified by the user's rules and feeds the gauge states. */
function GaugeVisual() {
	return (
		<div className="landing-step-visual" aria-hidden="true">
			<div className="landing-step-rules">
				{RULES.map((rule) => (
					<div className="landing-step-rule" key={rule.match}>
						<code>{rule.match}</code>
						<span className="landing-step-arrow">→</span>
						<span className="landing-step-category" style={{ background: rule.color }}>{rule.category}</span>
					</div>
				))}
			</div>
			<div className="landing-step-states">
				<span data-state="calm">En ritmo</span>
				<span data-state="tight">Ajustado</span>
				<span data-state="over">Vas rápido</span>
			</div>
		</div>
	);
}

const steps: readonly Step[] = [
	{
		number: "01",
		title: "Conectar",
		description: "Autoriza con Google el acceso de lectura a tu Gmail. Antes verás qué leemos, qué nunca hacemos y cómo salir; el detalle de permisos y datos está en Preguntas frecuentes.",
		Visual: ConnectVisual,
	},
	{
		number: "02",
		title: "Tu ciclo",
		description: "Elige cuándo empieza: Mes calendario, Desde mi día de pago u Otro rango. Suma tu ingreso (es opcional): queda solo en este navegador mientras tengas la sesión abierta y no lo guardamos. Después sincroniza para consultar los comprobantes compatibles de Banco de Chile.",
		Visual: CycleVisual,
	},
	{
		number: "03",
		title: "Tu medidor",
		description: "Con tu ingreso, ve cuánto te queda y si vas En ritmo, Ajustado o Vas rápido. Explora el resumen y los movimientos; corrige datos y categorías o agrega gastos manuales.",
		Visual: GaugeVisual,
	},
];

export function LandingHowItWorksSection() {
	return (
		<section className="landing-how-it-works-section" id="como-funciona" aria-labelledby="steps-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-how-it-works-heading">
						<p className="landing-eyebrow">Cómo funciona</p>
						<h2 id="steps-title">De tu Gmail a tu medidor del mes, en tres pasos.</h2>
						<p>Tú eliges tu ciclo de gastos. Gastos Controlados encuentra los comprobantes compatibles, organiza la información y te deja revisar cada resultado.</p>
					</div>
				</RevealOnScroll>
				<RevealOnScroll>
					<ol className="landing-step-tiles">
						{steps.map(({ number, title, description, Visual }) => (
							<li key={number}>
								<span className="landing-step-number">{number}</span>
								<h3>{title}</h3>
								<p>{description}</p>
								<Visual />
							</li>
						))}
					</ol>
				</RevealOnScroll>
			</div>
		</section>
	);
}
