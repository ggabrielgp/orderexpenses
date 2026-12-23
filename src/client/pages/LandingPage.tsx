import { LandingTourSection } from "../components/landing/LandingTourSection";
import { LandingHeader } from "../components/landing/LandingHeader";
import { LandingHero } from "../components/landing/LandingHero";
import { LandingProblemSection } from "../components/landing/LandingProblemSection";
import { LandingProductSection } from "../components/landing/LandingProductSection";
import { LandingCompatibilitySection } from "../components/landing/LandingCompatibilitySection";
import { LandingHowItWorksSection } from "../components/landing/LandingHowItWorksSection";
import { LandingDataMapSection } from "../components/landing/LandingDataMapSection";
import { LandingFaqSection } from "../components/landing/LandingFaqSection";
import { LandingFinalCta } from "../components/landing/LandingFinalCta";
import { LandingFooter } from "../components/landing/LandingFooter";
import { useLandingSession } from "../hooks/useLandingSession";

export function LandingPage() {
	const session = useLandingSession();

	return (
		<div className="landing-page">
			<LandingHeader session={session} />
			<main id="contenido">
				<LandingHero />
				<LandingProblemSection />
				<LandingProductSection />
				<LandingTourSection />
				<LandingCompatibilitySection />
				<LandingHowItWorksSection />
				<LandingDataMapSection />
				<LandingFaqSection />
				<LandingFinalCta />
			</main>
			<LandingFooter />
		</div>
	);
}
