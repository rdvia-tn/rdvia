import type { DashboardMessages } from "@rdvia/i18n";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "dashboard"; // DASHBOARD_NS
    resources: { dashboard: DashboardMessages };
  }
}
