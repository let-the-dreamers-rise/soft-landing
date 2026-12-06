import { ComparisonSection } from '@/components/comparison/ComparisonSection';
import { LiveCockpit } from '@/components/cockpit/LiveCockpit';
import { Hero } from '@/components/landing/Hero';
import { CockpitFrame, CtaSection, HowItWorks, ProblemSection, ProofStrip } from '@/components/landing/Sections';
import styles from './page.module.css';

export default function Home() {
  return (
    <div className={styles.home}>
      <Hero />
      <ProblemSection />
      <HowItWorks />
      <CockpitFrame>
        <LiveCockpit />
      </CockpitFrame>
      <ProofStrip />
      <div className="container">
        <ComparisonSection />
      </div>
      <CtaSection />
    </div>
  );
}
