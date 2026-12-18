---
status: accepted
date: 2026-12-15
decision-makers: [Rdvia tech lead]
---

# Google sign-in on the dashboard

## Context and problem statement

Owners and staff sign in to the dashboard with an email and a password. Issue #86 asks for Google sign-in next to it, validation of the form, and clearer errors.

Until now the dashboard started Firebase Auth without its pop-up and redirect code, on purpose: the page loaded no third-party script and the Content-Security-Policy (CSP) allowed no auth iframe. Google sign-in needs that code. Three things had to be decided: which flow, what it costs the CSP, and how an account without a password confirms a destructive action (ADR-0014 asks for the password again).

ADR numbers 0015 and 0016 are taken by open pull requests (billing, interim test environment).

## Decision drivers

- One more way to sign in, no new backend: accounts, role claims and rules stay as they are.
- The dashboard is not served from the project's auth domain (`<site>.web.app`, not `<project>.firebaseapp.com`).
- Keep the CSP as tight as the flow allows.
- Every account must be able to delete itself (privacy, ADR-0014).
- Third-party details come from the docs or the SDK source, not from memory.

## Considered options

**Flow**

- **Pop-up, `signInWithPopup`** (chosen). It works when the app is not on the auth domain. Firebase lists it as "Option 2: Switch to signInWithPopup()" for such apps, with the warning that "popups are occasionally blocked by the device or platform, and the flow is less smooth for mobile users".
- Redirect, `signInWithRedirect`. Firebase says "the redirect method is preferred on mobile devices", but for an app on another domain it needs one of the other options of the same page: the app's own domain as `authDomain`, a proxy to `firebaseapp.com`, or self-hosted helper files. To look at again when the dashboard gets its own domain.
- Google Identity Services (Google's own button, One Tap) with `signInWithCredential`. Another Google script, another CSP, and an OAuth client id to manage.

**Where the pop-up code is loaded**

- **In `initializeAuth`, as `getAuth()` does** (chosen). Firebase: "On mobile browsers, the library will automatically open an iframe to your Auth domain preemptively. This is done to make the experience seamless for most users, but it can impact performance by loading additional code right when the app starts." The SDK does the same on Safari (`_shouldInitProactively` in `@firebase/auth`). Without it the helper iframe loads after the click and the window opens late, which those browsers block.
- Per call. Nothing extra loads until the user clicks the Google button, but the click is exactly where a late window gets blocked.

**Accounts without a password**

- **Sign in with Google again, `reauthenticateWithPopup`** (chosen). It renews `auth_time` like the password check does, so the server is unchanged. `login_hint` preselects the account.
- Ask Google users to set a password first: one more flow, and it defeats the point of Google sign-in.
- Skip the recent-sign-in check for Google accounts: weakens ADR-0014.

## Decision outcome

**Login page** (`apps/dashboard/src/auth/`)

- "Continue with Google" above the email form, as a pop-up. The first Google sign-in creates the account; the user then goes through onboarding or opens an invitation link, as with a password. The Google window follows the app's language (`Auth.languageCode`). The button follows Google's rules for a custom button: white fill, `#747775` stroke, `#1F1F1F` text, the standard colour "G" unchanged. The shape and the font are the app's.
- A Google window the user closes is not an error. Clicking the button again replaces a window lost behind the browser.
- The form is checked when it is sent, per field: empty email or password, malformed email, short password on sign-up. The first wrong field gets the focus.
- Errors say what happened and what to do. Wrong email and wrong password read the same, and point Google users to their button. A failure of the Google flow that the page does not know reads "not available right now" with the Firebase code as reference: `auth/operation-not-allowed` (Google not enabled in the project), `auth/unauthorized-domain` (the site is not under Authorized domains).

**Account page**: an account whose providers do not include `password` confirms deleting or transferring by signing in with Google again. Another Google account is refused (`auth/user-mismatch`) and the message names the right one.

**CSP** (dashboard site in `firebase.json`)

- `script-src` adds `https://apis.google.com`. The SDK loads `https://apis.google.com/js/api.js`; that script loads a second one from the same host, at a path Google chooses, so the whole host is allowed.
- `frame-src` adds `https://rdvia-b824f.firebaseapp.com/__/auth/`, the helper iframe on the auth domain.
- Firebase publishes no CSP list for this flow on the web (it has one for Chrome extensions). These two come from the SDK source and were checked in a browser against the built dashboard.
- `firebase.json` names the auth domain of each project it is deployed to. A new project (staging, issue #19) must be added, or Google sign-in breaks there on mobile browsers and Safari. The smoke tests now fail when the deployed CSP does not allow the project's auth iframe.

**Project setup** (once, Firebase console → Authentication): enable the Google provider, and check the dashboard's domain is under Settings → Authorized domains. `apps/dashboard/README.md` has the steps.

### Consequences

- Good: one click for owners who have a Google account, no password to choose or forget.
- Good: no change to functions, rules or claims.
- Bad: the dashboard now trusts a Google script host, and `apis.google.com` serves more than this one script. On mobile browsers and Safari, Google's script and the helper iframe load on every start, as in any app using `getAuth()`.
- Bad: pop-ups can be blocked, for example inside the browsers of social apps. The page says so; email and password still work.
- Accounts with the same email (Firebase default "Link accounts that use the same email"). The app does not verify emails, so a password account is an untrusted provider for Firebase, and Google is trusted for `@gmail.com` addresses: "The trusted provider overwrites the untrusted provider." Someone who signed up with a password on a Gmail address and later uses "Continue with Google" keeps the same account and its business, but the password stops working; they go on with Google. For other addresses Firebase can refuse with `auth/account-exists-with-different-credential`; the page then says an account exists and to sign in with email and password. To confirm on the real project: the Auth emulator does not reproduce it.
- Confirming with Google proves a live Google session, not knowledge of a password. Accepted: the Google account's own protection applies, and destructive actions keep their explicit confirmation.
- Firebase Auth stores the Google display name and photo URL with the account: the `profile` scope is part of `GoogleAuthProvider`. The app reads only the email. The processing register is updated.
- The mobile app signs in with email and password only: an account created with Google cannot sign in on the phone yet (follow-up).
- There is still no "Forgot password" (follow-up).

### Confirmation

- Unit tests: the login page, the error mappings, the Account page, and where a user lands after signing in (`LoginPage.test.tsx`, `AccountPage.test.tsx`, `App.test.tsx`).
- `infra/tests/smoke.test.mjs`: the new CSP check.
- A browser run on the emulators in en, fr and ar, at 1280 px and 375 px: validation, wrong password, sign-in, Google sign-in and Google confirmation through the Auth emulator's stand-in for the Google window, then the built dashboard with its CSP (nothing blocked, the helper iframe out of sight).
- Only testable on the real project: the real Google window, pop-up blockers, and the same-email cases above.

## More information

- Issue #86; ADR-0014 (recent sign-in for destructive actions).
- Firebase: [Google sign-in on the web](https://firebase.google.com/docs/auth/web/google-signin), [custom dependencies](https://firebase.google.com/docs/auth/web/custom-dependencies), [redirect best practices](https://firebase.google.com/docs/auth/web/redirect-best-practices), [users and verified emails](https://firebase.google.com/docs/auth/users), [Chrome extensions (the only published CSP list)](https://firebase.google.com/docs/auth/web/chrome-extension).
- Google: [Sign in with Google branding guidelines](https://developers.google.com/identity/branding-guidelines), [`login_hint`](https://developers.google.com/identity/openid-connect/openid-connect).
