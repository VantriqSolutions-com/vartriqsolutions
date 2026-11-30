import { Mail, MapPin, Phone, Send } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SERVICES, SITE } from "@/lib/site-data";
import { submitSecureForm, type FormType } from "@/lib/submit-form";
import { TurnstileWidget } from "./TurnstileWidget";

const contactSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(100),
  email: z.string().trim().email("Please enter a valid email").max(150),
  phone: z
    .string()
    .trim()
    .max(30)
    .refine(
      (value) =>
        !value ||
        (/^\+?[0-9\s().-]+$/.test(value) &&
          value.replace(/\D/g, "").length >= 7 &&
          value.replace(/\D/g, "").length <= 15),
      "Please enter a valid phone number",
    )
    .optional(),
  service: z.string().min(1, "Please choose a service"),
  message: z.string().trim().min(10, "Tell us a little more (at least 10 characters)").max(2000),
});

type Errors = Partial<Record<keyof z.infer<typeof contactSchema>, string>>;

export function ContactSection({ initialFormType = "quote" }: { initialFormType?: FormType }) {
  const [errors, setErrors] = useState<Errors>({});
  const [formType, setFormType] = useState<"quote" | "consultation">(
    initialFormType === "consultation" ? "consultation" : "quote",
  );
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    setFormType(initialFormType === "consultation" ? "consultation" : "quote");
  }, [initialFormType]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    const parsed = contactSchema.safeParse(data);
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof Errors;
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    if (!captchaToken) {
      toast.error("Please complete the security check.");
      return;
    }

    setIsSubmitting(true);
    try {
      await submitSecureForm({
        ...parsed.data,
        phone: parsed.data.phone ?? "",
        formType,
        website: typeof data["website"] === "string" ? data["website"] : "",
        "cf-turnstile-response": captchaToken,
      });
      toast.success(
        formType === "consultation"
          ? "Thanks! We'll be in touch to arrange your consultation."
          : "Thank you! We'll get back to you within 24 hours.",
      );
      form.reset();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Your request couldn't be submitted.");
    } finally {
      setIsSubmitting(false);
      setCaptchaToken(null);
      setCaptchaResetKey((key) => key + 1);
    }
  }

  const info = [
    { icon: Mail, label: "Email us", value: SITE.email },
    { icon: Phone, label: "Call us", value: SITE.phone },
    { icon: MapPin, label: "Visit us", value: SITE.address },
  ];

  return (
    <section className="py-20 md:py-24">
      <div className="container-site grid min-w-0 gap-8 lg:grid-cols-[0.8fr_1.2fr]">
        <div className="bg-navy-gradient min-w-0 rounded-3xl p-6 text-navy-foreground sm:p-8 md:p-10">
          <h2 className="text-2xl font-extrabold sm:text-3xl">Let's Work Together</h2>
          <p className="mt-3 text-navy-muted">
            Have a project in mind? Tell us about it and get a free consultation and quote.
          </p>
          <ul className="mt-10 space-y-6">
            {info.map(({ icon: Icon, label, value }) => (
              <li key={label} className="flex items-center gap-4">
                <span className="grid size-12 place-items-center rounded-xl bg-primary text-primary-foreground">
                  <Icon className="size-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-navy-muted">{label}</p>
                  <p className="break-words font-semibold [overflow-wrap:anywhere]">{value}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <form
          onSubmit={onSubmit}
          noValidate
          className="min-w-0 rounded-3xl border border-border bg-card p-6 shadow-card sm:p-8 md:p-10"
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="requestType" label="I would like to" error={undefined}>
              <select
                id="requestType"
                name="requestType"
                value={formType}
                onChange={(event) => setFormType(event.target.value as "quote" | "consultation")}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="quote">Request a quote</option>
                <option value="consultation">Book a consultation</option>
              </select>
            </Field>
            <Field id="name" label="Your Name" error={errors.name}>
              <Input id="name" name="name" placeholder="John Smith" className="h-11" />
            </Field>
            <Field id="email" label="Your Email" error={errors.email}>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="you@company.com"
                className="h-11"
              />
            </Field>
            <Field id="phone" label="Phone (optional)" error={errors.phone}>
              <Input
                id="phone"
                name="phone"
                type="tel"
                placeholder="+1 555 000 0000"
                className="h-11"
              />
            </Field>
            <Field id="service" label="Service" error={errors.service}>
              <select
                id="service"
                name="service"
                defaultValue=""
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <option value="" disabled>
                  Choose a service
                </option>
                {SERVICES.map((s) => (
                  <option key={s.title} value={s.title}>
                    {s.title}
                  </option>
                ))}
                <option value="Other">Other</option>
              </select>
            </Field>
            <div className="sm:col-span-2">
              <Field id="message" label="Your Message" error={errors.message}>
                <Textarea
                  id="message"
                  name="message"
                  rows={5}
                  placeholder="Tell us about your project..."
                />
              </Field>
            </div>
          </div>
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            className="absolute -left-[9999px]"
          />
          <TurnstileWidget onTokenChange={setCaptchaToken} resetKey={captchaResetKey} />
          <Button
            type="submit"
            variant="brand"
            size="xl"
            className="mt-6 w-full sm:w-auto"
            disabled={isSubmitting || !captchaToken}
          >
            {isSubmitting
              ? "Sending..."
              : formType === "consultation"
                ? "Book Consultation"
                : "Send Message"}
            <Send />
          </Button>
        </form>
      </div>
    </section>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id} className="text-sm font-semibold text-foreground">
        {label}
      </Label>
      {children}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
