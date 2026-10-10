# Shipping policy and supplier ranges

Owner: you (E2 updates with real order data) · Loaded by: A1, A3, A4, A5, A9, E2
Review: monthly; weekly in Q4

Every delivery promise uses the **slowest** range of the product's supplier:
max processing + max transit, in business days. If a product's supplier is not in this
table, no agent may promise any delivery time for it.

## Suppliers
TODO(owner): replace the example rows with real suppliers and measured ranges.
| Supplier id | Name | Ships from | Processing (business days) min-max | Transit to US (business days) min-max | Carrier/method | Tracking | Duties (DDP?) | Products (handles or collection) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| CN-01 | EXAMPLE supplier | China | 1-3 | 8-15 | ePacket/YunExpress | yes | TODO | TODO |
| US-01 | EXAMPLE US warehouse | US | 1-2 | 3-6 | USPS Ground Advantage | yes | n/a | TODO |

## Customer-facing shipping
TODO(owner): copy the exact wording of the store's shipping policy page and settings.
- Shipping rates: TODO (free over $X? flat $Y?)
- Order processing cut-off time: TODO
- Ships to: TODO (contiguous US? AK/HI/PR?)

## Standard lines (generated from the table)
- PDP: "Ships in {proc_min}-{proc_max} business days; delivery in {proc_min+tr_min}-{proc_max+tr_max} business days."
- Never "fast", "express", "2-day" unless a method in this table supports it.

## Christmas 2026 cutoffs (computed per product)
- US-shipping supplier: last order = Dec 17 − max processing days.
- Overseas supplier: last order = Dec 24 − (max processing + max transit) − 2 days.
- USPS recommended last ship date for Ground Advantage to the contiguous US: Dec 17, 2026.
Store the computed date per product in the app (E2); in manual mode list them here:
| Handle | Supplier | Cutoff |
| --- | --- | --- |
| TODO | | |
