import featuredVideo from "@/assets/featuredimage.webm";

export function FeaturedVideo() {
  return (
    <section className="w-full overflow-hidden bg-navy">
      <video
        className="block h-[clamp(18rem,34vw,40rem)] w-full object-cover"
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        tabIndex={-1}
        aria-label="Featured Vantriqsolutions video"
      >
        <source src={featuredVideo} type="video/webm" />
        Your browser does not support HTML video.
      </video>
    </section>
  );
}
