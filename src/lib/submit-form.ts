export type FormType = "quote" | "consultation" | "newsletter";

export type SecureFormPayload = {
  formType: FormType;
  email: string;
  name?: string;
  phone?: string;
  service?: string;
  message?: string;
  website: string;
  "cf-turnstile-response": string;
};

export async function submitSecureForm(payload: SecureFormPayload): Promise<void> {
  let response: Response;
  try {
    response = await fetch("https://vantriqsolutions.netlify.app/.netlify/functions/submitform", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error("We couldn't connect. Please check your connection and try again.");
  }

  if (response.ok) return;

  if (response.status === 400) {
    throw new Error("Please check your details and complete the security check.");
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("Retry-After"));
    const wait =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? ` Please try again in ${Math.ceil(retryAfter / 60)} minute(s).`
        : " Please wait a few minutes before trying again.";
    throw new Error(`Too many submissions.${wait}`);
  }
  if (response.status >= 500) {
    throw new Error("We couldn't send your request right now. Please try again later.");
  }

  throw new Error("Your request couldn't be submitted. Please try again.");
}
