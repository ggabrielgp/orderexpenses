import { RevealOnScroll } from "./RevealOnScroll";
import "./landing-final-cta.css";

export function LandingFinalCta() {
	return (
		<section className="landing-final-cta" aria-labelledby="final-cta-title">
			<div className="landing-shell">
				<RevealOnScroll>
					<div className="landing-final-cta-card">
						<p className="landing-eyebrow">Empieza cuando quieras</p>
						<h2 id="final-cta-title">Mira tu medidor del mes, con o sin conectar Gmail.</h2>
						<p>Abre la demo con datos de ejemplo o entra para leer los avisos de Banco de Chile en solo lectura.</p>
						<div className="landing-final-cta-actions">
							<a className="landing-primary-button" href="/app">Comenzar ahora<span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></a>
							<a className="landing-secondary-button" href="/app/demo">Probar demo</a>
						</div>
					</div>
				</RevealOnScroll>
			</div>
		</section>
	);
}
