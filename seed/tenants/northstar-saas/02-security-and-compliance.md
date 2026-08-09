# Northstar Analytics — Security, Compliance and Reliability

## Certifications

Northstar Analytics holds a SOC 2 Type II report, renewed annually, most recently in March. The report is available under NDA and can be requested from your account team or at trust.northstaranalytics.com.

We are ISO 27001 certified. We are GDPR compliant and act as a data processor for customer data, with a standard Data Processing Addendum available for signature. We support CCPA and CPRA data subject requests. HIPAA compliance with a signed BAA is available on Enterprise plans only.

We are not currently FedRAMP authorized.

## Data handling

All data is encrypted in transit with TLS 1.3 and at rest with AES-256.

Customer data is hosted on AWS. The default region is us-east-1. EU data residency in eu-central-1 is available on Scale and Enterprise plans at no extra cost, and must be selected at workspace creation because it cannot be changed afterwards.

Backups are taken continuously with point-in-time recovery for 35 days. Our recovery point objective is 5 minutes and our recovery time objective is 4 hours.

Production access is restricted to on-call engineers, requires hardware key authentication, and is logged in an immutable audit trail.

We use subprocessors for hosting, email delivery, error tracking and payment processing. The current list is published at trust.northstaranalytics.com/subprocessors, and customers receive 30 days' notice of any change.

## Uptime and support

Our published uptime SLA is 99.9 per cent on Scale plans and 99.95 per cent on Enterprise plans, measured monthly. Service credits are 10 per cent of the monthly fee below the SLA, rising to 25 per cent below 99 per cent and 50 per cent below 95 per cent.

Historical uptime and live incident status are published at status.northstaranalytics.com.

Support hours are Monday to Thursday 08:00 to 20:00 Eastern Time, and Friday 08:00 to 18:00 Eastern. Enterprise customers have 24/7 on-call coverage for severity-one incidents.

## Account security

Two-factor authentication is available on every plan. SAML single sign-on with Okta, Azure AD, Google Workspace and any SAML 2.0 provider is available on Scale and Enterprise. SCIM user provisioning is Enterprise only.

Session timeout, IP allowlisting and enforced SSO are configurable on Scale and Enterprise.

## Data export and deletion

You can export all workspace data at any time, on any plan, as CSV or JSON from the UI, or via the API. There is no export fee and no lock-in.

After cancellation, data remains available for export for 30 days. It is then deleted from production within 7 days and purged from backups within 35 days. A written certificate of deletion is available on request.

## Penetration testing and disclosure

An independent penetration test is carried out annually and the executive summary is available under NDA. We run a private bug bounty programme; vulnerabilities can be reported to security@northstaranalytics.com and are acknowledged within one business day.
