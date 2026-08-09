# Northstar Analytics — Product, Integrations and Onboarding

## What Northstar does

Northstar Analytics is a product analytics platform for B2B software teams. It ingests product events, joins them to your CRM and billing data, and answers questions about activation, retention, expansion and churn without needing a data team.

Core features include funnels, cohort retention, path analysis, custom metrics, alerting on metric thresholds, and a warehouse-native mode that queries your own Snowflake or BigQuery rather than storing a copy.

## Getting data in

We provide SDKs for JavaScript, React, React Native, iOS (Swift), Android (Kotlin), Python, Ruby, Go, Java and PHP.

A server-side HTTP ingestion API accepts batches of up to 500 events per request, rate limited to 1,000 requests per minute per workspace.

Native warehouse connectors are available for Snowflake, BigQuery, Redshift and Databricks. Warehouse sync runs hourly by default and can be set to every 15 minutes on Scale and Enterprise.

We support Segment, RudderStack and mParticle as event sources, so if you already run a CDP no code changes are needed.

## Integrations

CRM integrations: Salesforce, HubSpot, Pipedrive and Attio, with bidirectional sync of account and user properties.

Billing integrations: Stripe, Chargebee, Recurly and Paddle, used to attach revenue to product behaviour.

Messaging and workflow: Slack, Microsoft Teams, PagerDuty, Zapier, and outbound webhooks on any alert.

Support tooling: Zendesk, Intercom and Front, so support conversations can be filtered by product usage.

Reverse ETL to push cohorts back into Salesforce, HubSpot or Customer.io is available on Scale and Enterprise.

## Limits

The API rate limit is 1,000 requests per minute per workspace on Growth and 5,000 on Scale and Enterprise.

A single event payload may be up to 32 KB. A workspace may define up to 500 custom properties on Growth and 2,000 on Scale.

Dashboards refresh every 15 minutes on Starter and Growth, and every 5 minutes on Scale and Enterprise. Real-time streaming views are Enterprise only.

## Onboarding and migration

Every plan includes self-serve onboarding with in-app guides and a documentation site at docs.northstaranalytics.com.

Scale and Enterprise plans include a guided onboarding programme: a kickoff call, a tracking-plan workshop, implementation review, and a training session for your team. Typical time to first dashboard is 8 business days.

We provide free migration assistance from Amplitude, Mixpanel, Heap and Pendo, including a script that maps your existing event taxonomy. Historical data backfill is included on Scale and Enterprise, and available on Growth for a one-off fee of $1,500.

## Demos

Product demos run 30 minutes and are available Monday to Friday. Technical deep-dive sessions run 60 minutes and include a solutions engineer.
