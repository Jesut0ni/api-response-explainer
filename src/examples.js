// Sample responses for the example buttons. They are written for this tool to show
// common situations. Keys, emails and IDs are made up.

const epoch = (minutesFromNow) => Math.floor(Date.now() / 1000) + minutesFromNow * 60;
const httpDate = (d) => d.toUTCString();

export const EXAMPLES = [
  {
    id: 'paystack-key',
    status: 401,
    label: 'Invalid API key',
    request: 'POST https://api.paystack.co/transaction/initialize',
    response: () => `HTTP/2 401
content-type: application/json; charset=utf-8
date: ${httpDate(new Date())}
x-request-id: 4f1c2b9e-7a3d-4e55-9c1a-2d8b6f0e3a71

{
  "status": false,
  "message": "Invalid key"
}`,
  },
  {
    id: 'graphql-200',
    status: 200,
    label: 'OK, but it failed',
    request: 'POST https://api.example.com/graphql',
    response: () => `HTTP/1.1 200 OK
Content-Type: application/json

{
  "data": { "viewer": { "name": "Ada" }, "orders": null },
  "errors": [
    {
      "message": "You must be logged in to view orders.",
      "path": ["orders"],
      "extensions": { "code": "UNAUTHENTICATED" }
    }
  ]
}`,
  },
  {
    id: 'github-rate',
    status: 403,
    label: 'Rate limited',
    request: 'GET https://api.github.com/repos/octocat/hello-world/issues',
    response: () => `HTTP/2 403
content-type: application/json; charset=utf-8
x-ratelimit-limit: 60
x-ratelimit-remaining: 0
x-ratelimit-reset: ${epoch(23)}
x-ratelimit-used: 60
x-github-request-id: C2B4:3F1A:9D2E11:A1B0C4:675A1F20

{
  "message": "API rate limit exceeded for 102.89.0.1. (But here's the good news: Authenticated requests get a higher rate limit. Check out the documentation for more details.)",
  "documentation_url": "https://docs.github.com/rest/overview/resources-in-the-rest-api#rate-limiting"
}`,
  },
  {
    id: 'stripe-declined',
    status: 402,
    label: 'Card declined',
    request: 'POST https://api.stripe.com/v1/payment_intents',
    response: () => `HTTP/1.1 402 Payment Required
Content-Type: application/json
Request-Id: req_8fK2mQ1xZ3aB

{
  "error": {
    "code": "card_declined",
    "decline_code": "insufficient_funds",
    "doc_url": "https://stripe.com/docs/error-codes/card-declined",
    "message": "Your card has insufficient funds.",
    "type": "card_error"
  }
}`,
  },
  {
    id: 'validation',
    status: 422,
    label: 'Validation errors',
    request: 'POST https://api.example.com/v1/customers',
    response: () => `HTTP/1.1 422 Unprocessable Content
Content-Type: application/json

{
  "message": "The given data was invalid.",
  "errors": {
    "email": ["The email has already been taken."],
    "phone": ["The phone must be in international format, e.g. +2348012345678."]
  }
}`,
  },
  {
    id: 'oauth',
    status: 400,
    label: 'Expired login code',
    request: 'POST https://auth.example.com/oauth/token',
    response: () => `HTTP/1.1 400 Bad Request
Content-Type: application/json
Cache-Control: no-store

{
  "error": "invalid_grant",
  "error_description": "The authorization code has expired or has already been used."
}`,
  },
  {
    id: 'html-502',
    status: 502,
    label: '502 error page',
    request: 'GET https://api.example.com/v1/reports/monthly',
    response: () => `HTTP/1.1 502 Bad Gateway
Server: nginx/1.24.0
Content-Type: text/html
Content-Length: 157

<html>
<head><title>502 Bad Gateway</title></head>
<body>
<center><h1>502 Bad Gateway</h1></center>
<hr><center>nginx/1.24.0</center>
</body>
</html>`,
  },
  {
    id: 'paystack-ok',
    status: 200,
    label: 'Successful payment',
    request: 'GET https://api.paystack.co/transaction/verify/ord_8f2k1',
    response: () => {
      const paid = new Date(Date.now() - 6 * 60 * 1000).toISOString().replace(/\.\d+Z$/, '.000Z');
      const created = new Date(Date.now() - 9 * 60 * 1000).toISOString().replace(/\.\d+Z$/, '.000Z');
      return `HTTP/2 200
content-type: application/json; charset=utf-8

{
  "status": true,
  "message": "Verification successful",
  "data": {
    "id": 4099260516,
    "domain": "test",
    "status": "success",
    "reference": "ord_8f2k1",
    "amount": 4550000,
    "currency": "NGN",
    "gateway_response": "Successful",
    "paid_at": "${paid}",
    "created_at": "${created}",
    "channel": "card",
    "customer": {
      "email": "amaka@example.com",
      "customer_code": "CUS_xnxdt6s1zg1f4nx"
    }
  }
}`;
    },
  },
];

export const COMPARE_EXAMPLE = {
  request: 'GET https://api.example.com/v2/orders/ord_8f2k1',
  working: `HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req_a91c

{
  "data": {
    "id": "ord_8f2k1",
    "status": "paid",
    "total": 45500,
    "currency": "NGN",
    "customer": { "id": "cus_311", "name": "Amaka Obi" },
    "items": [
      { "id": "itm_1", "qty": 2, "unit_price": 1500 },
      { "id": "itm_2", "qty": 1, "unit_price": 38000 }
    ],
    "updated_at": "2026-12-08T09:14:02Z"
  }
}`,
  failing: `HTTP/1.1 200 OK
Content-Type: application/json
X-Request-Id: req_f03d
Deprecation: true

{
  "data": {
    "id": "ord_8f2k1",
    "status": "paid",
    "total": "45500",
    "currency": "NGN",
    "customer": null,
    "items": [
      { "id": "itm_2", "qty": 1, "unit_price": 38000 },
      { "id": "itm_1", "qty": 2, "unit_price": 1500 }
    ],
    "updated_at": "2026-12-11T10:02:44Z"
  }
}`,
};
