import { sendPasswordResetEmail } from "firebase/auth";
import { services } from "../lib/firebase";

/**
 * Has Firebase Auth email its password reset link to an account (ADR-0023), after the `api` function checked and
 * recorded it (`operator.sendPasswordReset`). The email comes from the project's Firebase Auth template
 * (https://firebase.google.com/docs/auth/web/manage-users#send_a_password_reset_email).
 */
export async function emailPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(services().auth, email);
}
