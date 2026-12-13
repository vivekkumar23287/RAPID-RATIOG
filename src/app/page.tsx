import Navbar from "@/components/Navbar";
import HeroNew from "@/components/HeroNew";
import ScrollShowcase from "@/components/ScrollShowcase";
import MarqueeSection from "@/components/MarqueeSection";
import ServicesSection from "@/components/ServicesSection";
import StocksBadgeSection from "@/components/Stocksbadgesection";
import { LogosSection, FutureSection } from "@/components/Logosandfuture";
import ScrollCTA from "@/components/ScrollCTA";
import Footer from "@/components/Footer";
import { HomeBackgroundAndPrefetch, HomeInteractiveDemo } from "@/components/HomeClientBootstrap";

export default function HomePage() {
  return (
    <main className="noise-overlay" style={{ background: "transparent", minHeight: "100vh", position: "relative" }}>
      <HomeBackgroundAndPrefetch />
      <Navbar />
      <HeroNew />
      <ScrollShowcase />
      <MarqueeSection />
      <ServicesSection />
      <HomeInteractiveDemo />
      <StocksBadgeSection />
      <LogosSection />
      <FutureSection />
      <ScrollCTA />
      <Footer />
    </main>
  );
}
