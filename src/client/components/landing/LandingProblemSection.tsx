import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-bento.css";

const steps = [
	{
		step: "01",
		title: "Correo Banco de Chile",
		description: "El aviso llega a tu Gmail. Lo leemos en solo lectura, sin enviar ni modificar mensajes.",
		visual: "mail",
	},
	{
		step: "02",
		title: "Gasto clasificado",
		description: "Monto, fecha y comercio quedan en una categoría que puedes corregir cuando quieras.",
		visual: "tag",
	},
	{
		step: "03",
		title: "Medidor del mes",
		description: "Ves cuánto te queda y si vas En ritmo, Ajustado o Vas rápido en el ciclo que elegiste.",
		visual: "gauge",
	},
] as const;

function BentoVisual({ kind }: { kind: (typeof steps)[number]["visual"] }) {
	if (kind === "mail") {
		return (
			<svg className="landing-bento-visual" viewBox="0 0 160 88" aria-hidden="true">
				<rect x="18" y="16" width="124" height="56" rx="14" fill="currentColor" opacity="0.08" />
				<rect x="30" y="30" width="72" height="8" rx="4" fill="currentColor" opacity="0.28" />
				<rect x="30" y="46" width="96" height="8" rx="4" fill="currentColor" opacity="0.16" />
				<circle cx="126" cy="28" r="8" fill="currentColor" opacity="0.35" />
			</svg>
		);
	}
	if (kind === "tag") {
		return (
			<svg className="landing-bento-visual" viewBox="0 0 160 88" aria-hidden="true">
				<rect x="28" y="22" width="104" height="44" rx="16" fill="currentColor" opacity="0.08" />
				<circle cx="50" cy="44" r="8" fill="currentColor" opacity="0.35" />
				<rect x="66" y="38" width="50" height="12" rx="6" fill="currentColor" opacity="0.28" />
			</svg>
		);
	}
	return (
		<svg className="landing-bento-visual" viewBox="0 0 160 88" aria-hidden="true">
			<circle cx="80" cy="44" r="28" fill="none" stroke="currentColor" strokeWidth="8" opacity="0.16" />
			<circle cx="80" cy="44" r="28" fill="none" stroke="currentColor" strokeWidth="8" strokeDasharray="110 176" strokeLinecap="round" transform="rotate(-90 80 44)" opacity="0.7" />
		</svg>
	);
}

export function LandingProblemSection() {
	return (
		<section className="landing-feature-section landing-problem-section" id="problema" aria-labelledby="problem-title">
			<div className="landing-shell landing-section-content">
				<RevealOnScroll>
					<div className="landing-section-heading">
						<p className="landing-eyebrow">De Gmail al medidor</p>
						<h2 id="problem-title">Tres pasos, del correo al ritmo del mes.</h2>
						<p>El aviso del banco se convierte en un gasto clasificado y, al final, en el medidor que te dice cómo vas.</p>
					</div>
				</RevealOnScroll>
				<RevealOnScroll>
					<ol className="landing-bento-flow">
						{steps.map((card) => (
							<li className="landing-bento-card" key={card.title}>
								<span className="landing-bento-step">{card.step}</span>
								<BentoVisual kind={card.visual} />
								<h3>{card.title}</h3>
								<p>{card.description}</p>
							</li>
						))}
					</ol>
				</RevealOnScroll>
			</div>
		</section>
	);
}
