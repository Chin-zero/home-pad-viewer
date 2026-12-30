"""Adapter for an already authorized AccountUsage provider. No HA imports."""
from __future__ import annotations

import asyncio
import hmac
import re


def project(usage, key: str) -> dict:
    """Convert one selected upstream AccountUsage; never copy customer metadata."""
    account = usage.account.account_id
    if not account or not re.fullmatch('[a-fA-F0-9]{64}', key):
        raise ValueError('Missing account or invalid read key')
    bill = usage.billing_account
    return {
        'schema': 'homepad-grid-v1',
        'source': hmac.digest(key.encode(), account.encode(), 'sha256').hex()[:32],
        'latest_daily_usage': {'daily_history': [r.as_dict() for r in usage.readings]},
        'account_balance': {
            'state': bill.balance if bill else None,
            'balance_date': bill.date if bill else None,
            'account_type': ('prepaid' if bill.cons_type == '1' else 'postpaid') if bill else None,
        },
        'amount_due': {'state': bill.amount_due if bill else None},
        'latest_month_usage': {'monthly_bill_history': [r.as_dict() for r in usage.monthly_bills]},
        'current_month_usage': {'state': usage.current_month_total},
    }


async def collect(api, account_id: str, key: str) -> dict:
    """Use an authorized upstream client without constructing a login profile."""
    response = await api.async_query_history(months=2)
    selection = [v for v in response.values() if v.account.account_id == account_id]
    if len(selection) != 1 or not selection[0].readings:
        raise ValueError('No unambiguous matching account with readings')
    return project(selection[0], key)


async def poll(api, account_id, key, publish):
    """Stop on errors (including new verification) without replacing the last good snapshot."""
    while True:
        await publish(await collect(api, account_id, key))
        await asyncio.sleep(12 * 3600)
