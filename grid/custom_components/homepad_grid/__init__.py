"""Read-only adapter for hass-state-grid. No credentials for the utility."""
import hmac
import re
from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers import entity_registry as er

DOMAIN = 'homepad_grid'
ORIGIN = 'https://chin-zero.github.io'
FIELDS = {
    'latest_daily_usage': ('daily_history', 'latest_date'),
    'account_balance': ('account_type', 'balance_date'),
    'amount_due': (),
    'latest_month_usage': ('monthly_bill_history',),
    'current_month_usage': (),
}
HEADERS = {'Access-Control-Allow-Origin': ORIGIN, 'Cache-Control': 'no-store',
           'Vary': 'Origin', 'Access-Control-Allow-Headers': 'X-Homepad-Key',
           'Access-Control-Allow-Methods': 'GET, OPTIONS'}

def snapshot(hass, registry, selected):
    entity = registry.async_get(selected)
    if not entity or entity.platform != 'state_grid' or not entity.device_id or not entity.unique_id.endswith('_latest_daily_usage'):
        return None
    prefix = entity.unique_id.removesuffix('latest_daily_usage')
    result = {'source':entity.device_id}
    for key, fields in FIELDS.items():
        name = registry.async_get_entity_id('sensor', 'state_grid', prefix + key)
        other = registry.async_get(name) if name else None
        if not other or other.device_id != entity.device_id or other.config_entry_id != entity.config_entry_id:
            continue
        state = hass.states.get(name)
        if state is None or state.state == 'unavailable':
            continue
        values = {k:state.attributes.get(k) for k in fields}
        for history, allowed in [('daily_history', ('day','usage','charge','tip','peak','flat','valley')),
                                 ('monthly_bill_history', ('month','usage','charge'))]:
            if history in fields:
                values[history] = [{k:x.get(k) for k in allowed} for x in (values[history] or [])]
        result[key] = dict(state=state.state, **values)
    return result if result.get('latest_daily_usage',{}).get('daily_history') else None

async def async_setup(hass, config):
    opts = config[DOMAIN]
    key = opts.get('read_key', '')
    sensor_name = opts.get('daily_sensor','')
    if not isinstance(key,str) or not re.fullmatch('[a-fA-F0-9]{64}', key) or not isinstance(sensor_name,str) or not sensor_name.startswith('sensor.'):
        return False
    class Meter(HomeAssistantView):
        url='/api/homepad_grid/v1'
        name='api:homepad_grid:v1'
        requires_auth=False  # Dedicated random read key only. Never accept HA admin tokens.
        async def options(self, request):
            return web.Response(status=204, headers=HEADERS)
        async def get(self, request):
            if request.headers.get('Origin') != ORIGIN or not hmac.compare_digest(
                    request.headers.get('X-Homepad-Key','').encode(), key.encode()):
                return web.Response(status=403,headers=HEADERS)
            data=snapshot(hass,er.async_get(hass),sensor_name)
            if not data:
                return web.Response(status=503,headers=HEADERS)
            data['source']=hmac.digest(key.encode(),data['source'].encode(),'sha256').hex()[:32]
            return web.json_response(dict(schema='homepad-grid-v1', **data),headers=HEADERS)
    hass.http.register_view(Meter())
    return True
