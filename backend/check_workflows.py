"""Explicit live smoke test. Writes only to a newly created event."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import sys
import httpx

REMOTE = "--render" in sys.argv
if not REMOTE:
    from app import app


def request(method, path, **body):
    if REMOTE:
        response = httpx.request(method, "https://campusconnect-mce9.onrender.com/api/" + path,
                                 json=body or None, timeout=90,
                                 headers={"Origin": "https://campusconnect.vercel.app"})
        assert response.headers.get("access-control-allow-origin") == "*"
        return response.status_code, response.json()
    with app.test_client() as client:
        response = client.open("/api/" + path, method=method, json=body or None)
        return response.status_code, response.json


def call(method, path, expected=200, **body):
    code, data = request(method, path, **body)
    assert code == expected, (path, code, data.get("error") if isinstance(data, dict) else "")
    return data


def run():
    users = call('GET','users')
    a,b = [u['id'] for u in users if u['role'] in ('student','attendee')][:2]
    owner,other = [u['id'] for u in users if u['role']=='organizer'][:2]
    event = call('POST','events',201,title='Integration check '+str(uuid4()),capacity=1,organizer_id=owner)
    eid = event['id']
    path = 'events/'+eid
    print('Created temporary event',eid,flush=True)
    def register(uid):
        return request('POST','registrations',user_id=uid,event_id=eid)[0]
    try:
        assert any(e['id']==eid for e in call('GET','events'))
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(register,[a,b])) == [201,409]
        assert call('GET',path)['available']==0
        call('GET',path+'/registrations?organizer_id='+other,403)
        row, = call('GET',path+'/registrations?organizer_id='+owner)
        uid = row['user_id']
        assert row['users']['email'] and any(x['id']==row['id'] for x in call('GET','me/registrations?user_id='+uid))
        call('PATCH',path,organizer_id=owner,capacity=2,title=event['title']+' edited')
        assert register(uid)==409
        call('DELETE','registrations/'+row['id']+'?user_id='+uid)
        assert call('GET',path)['available']==2
        with ThreadPoolExecutor(2) as pool:
            assert sorted(pool.map(register,[a,a])) == [201,409]
        assert register(b)==201
        call('PATCH',path,409,organizer_id=owner,capacity=1)
        call('PATCH',path,organizer_id=owner,status='closed',capacity=3)
        assert call('GET',path)['status']=='closed'
        assert register(a)==409
        print('Workflow checks passed')
    finally:
        call('DELETE',path,organizer_id=owner)
        call('GET',path,404)
        print('Temporary event removed')


if __name__=='__main__':
    run()
