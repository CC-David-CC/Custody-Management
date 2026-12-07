"""Verify independent custody decisions with transaction-local Legal and Logistics fixtures.

Run as the owner of a disposable qualification DB after the named desktop referral test.
The final rollback removes both source fixtures and every test decision.
"""
import os
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
from custody_management import operate


def main():
    with psycopg.connect('',row_factory=dict_row) as db:
        assert db.info.dbname.startswith('webos_qa_') or db.info.dbname=='worldos_full_qualification'
        agency=db.execute("SELECT id FROM police.exercise WHERE name=%s",(os.environ["CUSTODY_TEST_AGENCY"],)).fetchone()["id"]
        prior=db.execute("SELECT * FROM custody.referral WHERE agency=%s",(agency,)).fetchone()
        sites=db.execute("""SELECT f.id,f.name,s.subject FROM custody.facility f JOIN custody.facility_staff s
            ON (f.agency,f.id)=(s.agency,s.facility) WHERE f.agency=%s ORDER BY f.name""",(agency,)).fetchall()
        sender,receiver=sites
        admit_order,release_order,job=uuid4(),uuid4(),uuid4()
        db.execute("CREATE TEMP TABLE orders(agency uuid,person text,ref uuid,purpose text,revision text,valid boolean)")
        db.execute("CREATE TEMP TABLE arrivals(agency uuid,transfer uuid,sender uuid,receiver uuid,job uuid,revision text)")
        db.execute("""CREATE OR REPLACE FUNCTION custody.verify_decision(agency uuid,person text,order_ref uuid,purpose text,incident integer,episode uuid,actor text)
            RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS
            'SELECT o.revision FROM pg_temp.orders o WHERE (o.agency,o.person,o.ref,o.purpose)=($1,$2,$3,$4) AND o.valid FOR SHARE'""")
        db.execute("""CREATE OR REPLACE FUNCTION custody.arrived_transport(agency uuid,transfer uuid,sender uuid,receiver uuid)
            RETURNS TABLE(job uuid,revision text) LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS
            'SELECT a.job,a.revision FROM pg_temp.arrivals a WHERE (a.agency,a.transfer,a.sender,a.receiver)=($1,$2,$3,$4) FOR SHARE'""")
        def command(actor,action,data,key=None):
            with db.transaction():
                db.execute("SET LOCAL ROLE police_training_app")
                result=operate(db,actor,dict(operation='command',agency=str(agency),action=action,data=data,mutation=str(key or uuid4())))
                db.execute("RESET ROLE")
                return result
        def denied(fn,reason):
            try:
                fn()
            except (ValueError,PermissionError) as e:
                assert reason in str(e),e
            else:
                raise AssertionError('Expected '+reason)
        def add_order(ref,purpose):
            db.execute("INSERT INTO orders VALUES(%s,%s,%s,%s,'edition-1',true)",(agency,prior["person"],ref,purpose))

        episode=uuid4()
        refer=dict(incident=prior["incident"],facility=str(sender["id"]),person=prior["person"],order=str(admit_order))
        assert command(prior["referred_by"],'Refer',refer,episode)==command(prior["referred_by"],'Refer',refer,episode)
        denied(lambda:command(prior["referred_by"],'Refer',dict(refer,order=str(release_order)),episode),'different details')
        def cmd(site,action,**data):
            return command(site["subject"],action,dict(episode=str(episode),**data))
        def owner():
            return db.execute("SELECT responsible FROM custody.custody_responsibility WHERE agency=%s AND episode=%s",(agency,episode)).fetchone()["responsible"]
        denied(lambda:cmd(sender,'Admit',reason='Check authority'),'has not verified')
        add_order(admit_order,'admission')
        db.execute("UPDATE orders SET valid=false WHERE ref=%s",(admit_order,))
        denied(lambda:cmd(sender,'Admit',reason='Order revoked'),'has not verified')
        db.execute("UPDATE orders SET valid=true,revision='edition-3' WHERE ref=%s",(admit_order,))
        cmd(sender,'Admit',reason='Verified admission')
        assert owner()==sender['id']
        cmd(sender,'Assign housing',housing='Intake room')
        item=cmd(sender,'Receive item',description='Keys')['item']
        cmd(sender,'Record visit',visitor='Visitor A')
        def offer():
            key=uuid4()
            command(sender['subject'],'Request transfer',dict(episode=str(episode),receiver=str(receiver['id']),reason='Receiving facility placement'),key)
            return key
        refused=offer()
        denied(offer,'outstanding transfer')
        db.execute("SELECT custody.receive_transport(%s,false,NULL,'Transport unavailable')",(refused,))
        summary=operate(db,sender['subject'],dict(operation='state',agency=str(agency)))
        assert next(r for r in summary['episodes'] if r['id']==episode)['job_reason']=='Transport unavailable'
        cmd(receiver,'Refuse transfer',transfer=str(refused),reason='Placement unavailable')
        assert owner()==sender['id']
        approved=offer()
        denied(lambda:cmd(receiver,'Accept transfer',transfer=str(approved),reason='Ready'),'confirm arrival')
        denied(lambda:cmd(receiver,'Release',order=str(release_order)),'responsible facility')
        assert db.execute('SELECT count(*) AS n FROM custody.transport_request WHERE event_id=%s',(approved,)).fetchone()['n']==1
        for _ in range(2):
            db.execute("SELECT custody.receive_transport(%s,true,%s,'Transport accepted')",(approved,job))
        assert db.execute('SELECT count(*) AS n FROM custody.transport_receipt WHERE event_id=%s',(approved,)).fetchone()['n']==1
        denied(lambda:cmd(receiver,'Accept transfer',transfer=str(approved),reason='Ready'),'confirm arrival')
        db.execute("INSERT INTO arrivals VALUES(%s,%s,%s,%s,%s,'arrival-1')",(agency,approved,sender['id'],receiver['id'],job))
        cmd(receiver,'Accept transfer',transfer=str(approved),reason='Arrival verified')
        assert owner()==receiver['id']
        denied(lambda:cmd(sender,'Assign housing',housing='Prior facility'),'responsible facility')
        cmd(receiver,'Assign housing',housing='Receiving room')
        denied(lambda:cmd(receiver,'Release',order=str(release_order)),'every held item')
        cmd(receiver,'Return item',item=item,receipt='Returned to the person')
        denied(lambda:cmd(receiver,'Release',order=str(admit_order)),'has not verified')
        add_order(release_order,'release')
        cmd(receiver,'Release',order=str(release_order))
        assert owner() is None
        for site in sites:
            result=operate(db,site['subject'],dict(operation='state',agency=str(agency)))
            episode_row=next(row for row in result['episodes'] if row['id']==episode)
            assert episode_row['outstanding']=='Released'
            assert [r['kind'] for r in episode_row['history']].count('Accept transfer')==1
        db.rollback()
    print('PASS rolled-back source contracts, revoked admission, duplicate request, refusal, delivery retry, verified arrival, placement, visit, property accounting, release and both final views.')


if __name__=='__main__':
    main()
