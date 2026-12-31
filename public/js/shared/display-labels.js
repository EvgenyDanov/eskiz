import { t, escapeLanguageHtml } from '../i18n.js'

// Presentation only: callers pass canonical built-in enum values, never names or free text.
const labels = Object.freeze({
"agent-scope": {"pricing:read":["display-labels.agent-scope.pricing-read","Read price books and custom matrices"],"customers:read":["display-labels.agent-scope.customers-read","Read customers"],"customers:write":["display-labels.agent-scope.customers-write","Create customers"],"estimates:read":["display-labels.agent-scope.estimates-read","Read estimates"],"estimates:write":["display-labels.agent-scope.estimates-write","Create draft estimates"],"invoices:read":["display-labels.agent-scope.invoices-read","Read invoices"],"payments:read":["display-labels.agent-scope.payments-read","Read payments"],"jobs:read":["display-labels.agent-scope.jobs-read","Read jobs"],"jobs:stage":["display-labels.agent-scope.jobs-stage","Change job stages"],"production:read":["display-labels.agent-scope.production-read","Read tasks, department queues and team names"],"production:write":["display-labels.agent-scope.production-write","Complete, assign and schedule production tasks"]},
"preview-command": {"Get a quote":["display-labels.preview-command.get-a-quote","Get a quote"],"What is your minimum?":["display-labels.preview-command.what-is-your-minimum","What is your minimum?"],"Talk to a person":["display-labels.preview-command.talk-to-a-person","Talk to a person"]},

"automation-trigger": {"estimate.sent":["display-labels.automation-trigger.estimate-sent","Estimate is sent"],"estimate.approved":["display-labels.automation-trigger.estimate-approved","Estimate is approved"],"estimate.stale":["display-labels.automation-trigger.estimate-stale","Estimate has gone quiet"],"invoice.paid":["display-labels.automation-trigger.invoice-paid","Invoice is paid in full"],"invoice.overdue":["display-labels.automation-trigger.invoice-overdue","Invoice goes past due"],"art.sent":["display-labels.automation-trigger.art-sent","Proof is sent to customer"],"art.approved":["display-labels.automation-trigger.art-approved","Proof is approved"],"art.rejected":["display-labels.automation-trigger.art-rejected","Customer requests changes"],"art.waiting":["display-labels.automation-trigger.art-waiting","Proof has sat unanswered"],"job.stage":["display-labels.automation-trigger.job-stage","Job reaches a stage"],"job.status":["display-labels.automation-trigger.job-status","Job gets one of your statuses"],"job.due_soon":["display-labels.automation-trigger.job-due-soon","Job is due soon"],"job.at_risk":["display-labels.automation-trigger.job-at-risk","Deadline slips past what was promised"],"contact.created":["display-labels.automation-trigger.contact-created","New customer is added"],"opportunity.won":["display-labels.automation-trigger.opportunity-won","A deal is won"],"opportunity.lost":["display-labels.automation-trigger.opportunity-lost","A deal is lost"],"conversation.received":["display-labels.automation-trigger.conversation-received","Customer sends a message"]},
"automation-action": {"email.customer":["display-labels.automation-action.email-customer","Email the customer"],"sms.customer":["display-labels.automation-action.sms-customer","Text the customer"],"notify.staff":["display-labels.automation-action.notify-staff","Notify the shop"],"contact.tag":["display-labels.automation-action.contact-tag","Tag the customer"],"job.move":["display-labels.automation-action.job-move","Move the job to a stage"],"job.flag_rush":["display-labels.automation-action.job-flag-rush","Flag the job as rush"],"note.log":["display-labels.automation-action.note-log","Write a note on the timeline"],"webhook.post":["display-labels.automation-action.webhook-post","Send a webhook (Zapier, etc.)"],"wait":["display-labels.automation-action.wait","Wait, then continue"]},
"automation-condition": {"total_over":["display-labels.automation-condition.total-over","Order total is over"],"total_under":["display-labels.automation-condition.total-under","Order total is under"],"has_tag":["display-labels.automation-condition.has-tag","Customer has tag"],"is_rush":["display-labels.automation-condition.is-rush","Job is a rush"],"decoration_is":["display-labels.automation-condition.decoration-is","Decoration is"]},
"automation-param": {"estimate.stale:days":["display-labels.automation-param.estimate-stale-days","Days with no answer"],"invoice.overdue:days":["display-labels.automation-param.invoice-overdue-days","Days past due"],"art.waiting:days":["display-labels.automation-param.art-waiting-days","Days waiting"],"job.stage:stage":["display-labels.automation-param.job-stage-stage","Stage"],"job.status:status_id":["display-labels.automation-param.job-status-status-id","Status"],"job.due_soon:days":["display-labels.automation-param.job-due-soon-days","Days before due"]},
"automation-field": {"email.customer:subject":["display-labels.automation-field.email-customer-subject","Subject"],"email.customer:body":["display-labels.automation-field.email-customer-body","Message"],"sms.customer:body":["display-labels.automation-field.sms-customer-body","Message"],"notify.staff:body":["display-labels.automation-field.notify-staff-body","Message"],"contact.tag:tag":["display-labels.automation-field.contact-tag-tag","Tag"],"job.move:stage":["display-labels.automation-field.job-move-stage","Stage"],"note.log:body":["display-labels.automation-field.note-log-body","Note"],"webhook.post:url":["display-labels.automation-field.webhook-post-url","Webhook URL (https)"],"wait:days":["display-labels.automation-field.wait-days","Days to wait"]},
"automation-status": {"orphaned":["display-labels.automation-status.orphaned","Orphaned"],"failed":["display-labels.automation-status.failed","Failed"],"paused":["display-labels.automation-status.paused","Paused"],"recipient_review":["display-labels.automation-status.recipient-review","Recipient review"],"error":["display-labels.automation-status.error","Error"],"skipped":["display-labels.automation-status.skipped","Skipped"],"ran":["display-labels.automation-status.ran","Ran"]},
"cost-basis": {"Recorded operation time":["display-labels.cost-basis.recorded-operation-time","Recorded operation time"],"Mixed / planned operation time":["display-labels.cost-basis.mixed-planned-operation-time","Mixed / planned operation time"],"Legacy estimated labor":["display-labels.cost-basis.legacy-estimated-labor","Legacy estimated labor"],"Customer supplied":["display-labels.cost-basis.customer-supplied","Customer supplied"],"Entered total material cost":["display-labels.cost-basis.entered-total-material-cost","Entered total material cost"],"Quote / catalog estimate":["display-labels.cost-basis.quote-catalog-estimate","Quote / catalog estimate"],"Legacy decoration estimate; may include outside labor. Override with supplies-only cost when adding in-house operations.":["display-labels.cost-basis.legacy-decoration-estimate-may-include-outside-labor-override-with-supplies-only-cost-when-adding-in-house-operations","Legacy decoration estimate; may include outside labor. Override with supplies-only cost when adding in-house operations."],"Entered decoration supplies / outside decoration":["display-labels.cost-basis.entered-decoration-supplies-outside-decoration","Entered decoration supplies / outside decoration"],"planned":["display-labels.cost-basis.planned","Planned"],"recorded":["display-labels.cost-basis.recorded","Recorded"]},

  "margin": {"LOSING MONEY":["display-labels.margin.losing-money","LOSING MONEY"],"Too thin":["display-labels.margin.too-thin","Too thin"],"Tight":["display-labels.margin.tight","Tight"],"Healthy":["display-labels.margin.healthy","Healthy"],"Strong":["display-labels.margin.strong","Strong"]},
  "job-stage": {
    "new": [
      "display-labels.job-stage.new",
      "New"
    ],
    "art_approval": [
      "display-labels.job-stage.art-approval",
      "Art approval"
    ],
    "prepress": [
      "display-labels.job-stage.prepress",
      "Prepress"
    ],
    "production": [
      "display-labels.job-stage.production",
      "Production"
    ],
    "qc": [
      "display-labels.job-stage.qc",
      "QC"
    ],
    "shipping": [
      "display-labels.job-stage.shipping",
      "Shipping"
    ],
    "complete": [
      "display-labels.job-stage.complete",
      "Complete"
    ]
  },
  "order-hint": {
    "quote": [
      "display-labels.order-hint.quote",
      "Quoted, waiting on the customer"
    ],
    "paid": [
      "display-labels.order-hint.paid",
      "Money in - safe to start"
    ],
    "mockup": [
      "display-labels.order-hint.mockup",
      "Artwork signed off"
    ],
    "printing": [
      "display-labels.order-hint.printing",
      "On the press"
    ],
    "shipped": [
      "display-labels.order-hint.shipped",
      "Out the door"
    ]
  },
  "opportunity-source": {
    "manual": [
      "display-labels.opportunity-source.manual",
      "Manual"
    ],
    "estimate": [
      "display-labels.opportunity-source.estimate",
      "Estimate"
    ],
    "referral": [
      "display-labels.opportunity-source.referral",
      "Referral"
    ]
  },
  "decoration": {
    "Screen Print": [
      "display-labels.decoration.screen-print",
      "Screen Print"
    ],
    "DTF Transfer": [
      "display-labels.decoration.dtf-transfer",
      "DTF Transfer"
    ],
    "Embroidery": [
      "display-labels.decoration.embroidery",
      "Embroidery"
    ],
    "UV DTF": [
      "display-labels.decoration.uv-dtf",
      "UV DTF"
    ],
    "Vinyl": [
      "display-labels.decoration.vinyl",
      "Vinyl"
    ],
    "Patch": [
      "display-labels.decoration.patch",
      "Patch"
    ],
    "Laser": [
      "display-labels.decoration.laser",
      "Laser"
    ],
    "Promo": [
      "display-labels.decoration.promo",
      "Promo"
    ],
    "Sublimation": ["display-labels.decoration.sublimation", "Sublimation"],
    "Технология требует проверки": ["display-labels.decoration.review", "Technique needs review"],
    "Смешанные технологии": ["display-labels.decoration.mixed", "Mixed techniques"]
  },
  "aging": {
    "Current": [
      "display-labels.aging.current",
      "Current"
    ],
    "1-30 days": [
      "display-labels.aging.1-30-days",
      "1-30 days"
    ],
    "31-60 days": [
      "display-labels.aging.31-60-days",
      "31-60 days"
    ],
    "61-90 days": [
      "display-labels.aging.61-90-days",
      "61-90 days"
    ],
    "90+ days": [
      "display-labels.aging.90-days",
      "90+ days"
    ]
  },
  "event": {
    "estimate": [
      "display-labels.event.estimate",
      "Estimate"
    ],
    "invoice": [
      "display-labels.event.invoice",
      "Invoice"
    ],
    "payment": [
      "display-labels.event.payment",
      "Payment"
    ],
    "art": [
      "display-labels.event.art",
      "Art"
    ],
    "job": [
      "display-labels.event.job",
      "Job"
    ],
    "stage": [
      "display-labels.event.stage",
      "Stage"
    ],
    "contact": [
      "display-labels.event.contact",
      "Contact"
    ],
    "note": [
      "display-labels.event.note",
      "Note"
    ]
  },
  "rush": {
    "RUSH": [
      "display-labels.rush.rush",
      "RUSH"
    ]
  }
})
export function enumText(group, value, fallback = value, translate = t) {
  const table = Object.hasOwn(labels, group) ? labels[group] : null
  if (!table || !Object.hasOwn(table, value)) return String(fallback ?? '')
  const [key, en] = table[value]
  return translate(key, en)
}
export function enumHtml(group, value, fallback = value, translate = t) {
  return escapeLanguageHtml(enumText(group, value, fallback, translate))
}
