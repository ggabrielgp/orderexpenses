import { useState } from "react";
import { RevealOnScroll } from "./RevealOnScroll";
import { DEFAULT_HERO_GAUGE_SCENARIO, HeroGaugePreview } from "./HeroGaugePreview";
import type { HeroGaugeScenarioId } from "./heroGaugeScenarios";
import "./landing-brand.css";
import "./landing-hero-stage.css";

export function LandingHero() {
	const [scenario, setScenario] = useState<HeroGaugeScenarioId>(DEFAULT_HERO_GAUGE_SCENARIO);
	return (
		<section className="landing-hero" aria-labelledby="hero-title">
			<div className="landing-shell landing-hero-grid">
				<RevealOnScroll className="landing-hero-copy">
					<p className="landing-hero-badge"><span className="material-symbols-outlined" aria-hidden="true">bolt</span>Tu ciclo de gastos, más claro</p>
					<h1 id="hero-title">
						<span>Tus comprobantes,</span>
						<span>en un medidor del mes.</span>
					</h1>
					<p className="landing-hero-description">Lee los avisos de Banco de Chile en tu Gmail. Mira si vas En ritmo, Ajustado o Vas rápido, y corrige lo que haga falta.</p>
					<div className="landing-hero-gauge-mobile">
						<HeroGaugePreview compact scenario={scenario} onScenarioChange={setScenario} />
					</div>
					<div className="landing-hero-actions">
						<a className="landing-primary-button" href="/app">Comenzar ahora<span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></a>
						<div className="landing-demo-action"><a className="landing-secondary-button" href="/app/demo">Probar demo</a><span>Sin conectar tu cuenta</span></div>
					</div>
					<dl className="landing-hero-facts">
						<div><dt>Fuente actual</dt><dd>Banco de Chile</dd></div>
						<div><dt>Vista</dt><dd>Medidor del mes</dd></div>
						<div><dt>Control</dt><dd>Siempre editable</dd></div>
					</dl>
				</RevealOnScroll>
				<RevealOnScroll className="landing-stage-reveal">
					<figure className="landing-stage" aria-label="Medidor de ejemplo del mes, con escenarios En ritmo, Ajustado y Vas rápido">
						<div className="landing-hero-preview-card">
							<HeroGaugePreview scenario={scenario} onScenarioChange={setScenario} />
						</div>
						<ul className="landing-hero-privacy-chips">
							<li className="landing-hero-privacy-chip">Gmail · Solo lectura</li>
							<li className="landing-hero-privacy-chip">En memoria · 0 gastos guardados</li>
						</ul>
						<figcaption className="landing-stage-caption">Ejemplo interactivo · datos sintéticos</figcaption>
					</figure>
				</RevealOnScroll>
			</div>
		</section>
	);
}
