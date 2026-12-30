"""Explicit live smoke test. Writes only to a newly created event."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from app import app

def call(method, path, expected=200, **body):
    with app.test_client() as client:
        r = client.open('/api/'+path, method=method, json=body or None)
        assert r.status_code == expected, (path, r.status_code, r.json.get('error') if isinstance(r.json,dict) else '')
        return r.json

def run():
    users = call('GET','users')
    a,b = [u['id'] for u in users if u['role'] in ('student','attendee')][:2]
    owner,other = [u['id'] for u in users if u['role']=='organizer'][:2]
    event = call('POST','events',201,title='Integration check '+str(uuid4()),capacity=1,organizer_id=owner)
    eid = event['id']
    path = 'events/'+eid
    print('Created temporary event',eid,flush=True)
    def register(uid):
        with app.test_client() as c:
            return c.post('/api/registrations',json=dict(user_id=uid,event_id=eid)).status_code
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
        with app.test_client() as c:
            result=c.delete('/api/'+path,json=dict(organizer_id=owner))
            if result.status_code==409:
                print(result.json)
                for row in call('GET',path+'/registrations?organizer_id='+owner):
                    call('DELETE','registrations/'+row['id']+'?user_id='+row['user_id'])
                call('DELETE',path,organizer_id=owner)
            else:
                assert result.status_code==200, result.json
        call('GET',path,404)
        print('Temporary event removed')

if __name__=='__main__':
    run()
