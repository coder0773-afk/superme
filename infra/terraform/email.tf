# With a domain: the domain is the SES identity, signed with DKIM, with SPF and DMARC records.
resource "aws_sesv2_email_identity" "domain" {
  count          = local.custom_domain ? 1 : 0
  email_identity = var.domain
  dkim_signing_attributes { next_signing_key_length = "RSA_2048_BIT" }
}

moved {
  from = aws_sesv2_email_identity.domain
  to   = aws_sesv2_email_identity.domain[0]
}

resource "aws_route53_record" "dkim" {
  count   = local.custom_domain ? 3 : 0
  zone_id = var.route53_zone_id
  name    = "${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.domain[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_route53_record" "spf_dmarc" {
  for_each = local.custom_domain ? { (var.domain) = "v=spf1 include:amazonses.com ~all", "_dmarc.${var.domain}" = "v=DMARC1; p=quarantine; rua=mailto:dmarc@${var.domain}" } : {}
  zone_id  = var.route53_zone_id
  name     = each.key
  type     = "TXT"
  ttl      = 1800
  records  = [each.value]
}

# Without a domain (staging): one verified sender address. SES emails it a link that must be clicked before it can
# send. Mail from a personal address sent through SES fails that address's domain DMARC alignment, so expect it in
# spam: acceptable for testing, not for real users.
resource "aws_sesv2_email_identity" "sender" {
  count          = local.custom_domain ? 0 : 1
  email_identity = var.ses_sender_email
}

data "aws_caller_identity" "current" {}

locals {
  ses_identity_arn = local.custom_domain ? aws_sesv2_email_identity.domain[0].arn : aws_sesv2_email_identity.sender[0].arn
}
