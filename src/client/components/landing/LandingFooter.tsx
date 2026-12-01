import { BrandMark } from "../brand/BrandMark";

export function LandingFooter() {
	return (
		<footer className="landing-footer">
			<div className="landing-shell landing-footer-content">
				<div className="landing-footer-brand">
					<a href="/">
						<BrandMark className="landing-footer-brand-icon" size={22} />
						Gastos Controlados
					</a>
					<span>© 2026 Gastos Controlados · Hecho en Chile</span>
				</div>
				<nav className="landing-footer-nav" aria-label="Navegación del pie">
					<a href="#producto">Producto</a>
					<a href="#como-funciona">Cómo funciona</a>
					<a href="#seguridad">Privacidad</a>
					<a href="#preguntas">Preguntas</a>
					<a href="/app/demo">Demo</a>
				</nav>
			</div>
		</footer>
	);
}
