resource "aws_sesv2_email_identity" "domain" {
  email_identity = var.domain
  dkim_signing_attributes { next_signing_key_length = "RSA_2048_BIT" }
}

resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = var.route53_zone_id
  name    = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_route53_record" "spf_dmarc" {
  for_each = { (var.domain) = "v=spf1 include:amazonses.com ~all", "_dmarc.${var.domain}" = "v=DMARC1; p=quarantine; rua=mailto:dmarc@${var.domain}" }
  zone_id  = var.route53_zone_id
  name     = each.key
  type     = "TXT"
  ttl      = 1800
  records  = [each.value]
}
