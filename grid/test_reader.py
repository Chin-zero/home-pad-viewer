import asyncio, json, types, sys
from types import SimpleNamespace as NS
from pathlib import Path
mock=NS(Response=lambda **kw: kw,json_response=lambda o,**kw:o)
for n in ('aiohttp','homeassistant','homeassistant.components','homeassistant.components.http','homeassistant.helpers'):
    sys.modules[n]=types.ModuleType(n)
sys.modules['aiohttp'].web=mock
sys.modules['homeassistant.components.http'].HomeAssistantView=object
sys.modules['homeassistant.helpers'].entity_registry=NS(async_get=lambda h:h.reg)
from custom_components.homepad_grid import async_setup,ORIGIN
entities={}
states={}
for dev in ['new','old']:
    for k in ['latest_daily_usage','account_balance','latest_month_usage','amount_due','current_month_usage']:
        name='sensor.'+dev+'_'+k
        entities[name]=NS(device_id=dev,platform='state_grid',unique_id=name,config_entry_id='both')
        states[name]=NS(state='0' if dev=='new' else '555',attributes=dict(address='private',account_type='prepaid',balance_date='20250103',daily_history=[dict(day='2025-01-01',usage=0,charge=0,address='secret'),dict(day='2025-01-03',usage=4.5,peak=2.5)],monthly_bill_history=[dict(month='2024-12',usage=50,charge=26)]))
views=[]
h=NS(reg=NS(async_get=entities.get,async_get_entity_id=lambda a,b,c:c),states=states,http=NS(register_view=views.append))
key='a'*64
assert asyncio.run(async_setup(h,{'homepad_grid':dict(read_key=key,daily_sensor='sensor.new_latest_daily_usage')}))
def read(k=key,o=ORIGIN):
    return asyncio.run(views[0].get(NS(headers={'Origin':o,'X-Homepad-Key':k})))
assert read('wrong')['status']==403 and read(o='https://other.example')['status']==403
result=read()
assert 'private' not in str(result) and '555' not in str(result) and 'secret' not in str(result)
print(json.dumps(result))
entities['sensor.new_account_balance'].device_id='old'
assert 'account_balance' not in read()
states['sensor.new_latest_daily_usage'].state='unavailable'
assert read()['status']==503

from standalone import collect
class Provider:
    async def async_query_history(self,months):
        assert months==2
        def item(n):
            reading=NS(as_dict=lambda:dict(day='2025-01-02',usage=n))
            return NS(account=NS(account_id=str(n)),readings=[reading],monthly_bills=[],current_month_total=n,
                      billing_account=NS(cons_type='2',balance=None,date='20250103',amount_due=23))
        return {'a':item(9),'b':item(7)}
p=asyncio.run(collect(Provider(),'7',key))
assert p['amount_due']['state']==23 and p['account_balance']['state'] is None
assert p['latest_daily_usage']['daily_history'][0]['usage']==7
try:
    asyncio.run(collect(Provider(),'8',key))
    raise AssertionError('wrong account')
except ValueError:
    pass
