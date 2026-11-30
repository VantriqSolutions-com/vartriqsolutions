import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { CONTACT_FAQS } from "@/lib/site-data";

export function ContactFaq() {
  return (
    <section id="faq" className="py-16 md:py-20">
      <div className="container-site">
        <div className="mx-auto max-w-3xl">
          <div className="text-center">
            <span className="section-tag">FAQs</span>
            <h2 className="mt-4 text-3xl font-extrabold text-foreground md:text-4xl">
              Frequently Asked Questions
            </h2>
            <p className="mt-3 text-muted-foreground">
              Find answers to common questions about our pricing and services.
            </p>
          </div>

          <Accordion type="single" collapsible className="mt-8 w-full">
            {CONTACT_FAQS.map((faq, index) => (
              <AccordionItem
                key={faq.question}
                value={`contact-faq-${index}`}
                className="border-border"
              >
                <AccordionTrigger className="text-left text-base font-semibold text-foreground hover:no-underline">
                  {faq.question}
                </AccordionTrigger>
                <AccordionContent className="leading-relaxed text-muted-foreground">
                  {faq.answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </div>
    </section>
  );
}
