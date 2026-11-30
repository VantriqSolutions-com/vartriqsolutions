import featuredVideo from "@/assets/featuredimage.mp4";

import { SectionHeading } from "./SectionHeading";

export function FeaturedVideo() {
  return (
    <section className="bg-muted/30 py-20 md:py-24">
      <div className="container-site">
        <SectionHeading
          tag="Featured video"
          title="A Closer Look at Vantriqsolutions"
          subtitle="See how our team helps businesses move forward with practical, growth-focused solutions."
        />
        <div className="mx-auto mt-12 max-w-5xl overflow-hidden rounded-3xl border border-border bg-card shadow-card">
          <video
            className="aspect-video w-full bg-navy object-cover"
            controls
            playsInline
            preload="metadata"
            aria-label="Featured Vantriqsolutions video"
          >
            <source src={featuredVideo} type="video/mp4" />
            Your browser does not support HTML video.
          </video>
        </div>
      </div>
    </section>
  );
}
