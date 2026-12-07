"""Custody episode commands for signed WorldOS agency and facility desks."""
from uuid import UUID
from psycopg.types.json import Jsonb


def identifier(value):
    try:
        return UUID(str(value))
    except ValueError as exc:
        raise ValueError("Choose a valid record.") from exc


def detail(data, key, maximum=1000):
    value = data.get(key)
    if not isinstance(value, str) or not 0 < len(value.strip()) <= maximum:
        raise ValueError("Enter " + key + ".")
    return value.strip()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def facilities(db, agency, subject):
    return db.execute("""SELECT f.id,f.name,s.subject IS NOT NULL AS staffed FROM custody.facility f
        LEFT JOIN custody.facility_staff s ON (s.agency,s.facility,s.subject)=(f.agency,f.id,%s)
        WHERE f.agency=%s ORDER BY f.name""",(subject,agency)).fetchall()


def desks(db, subject):
    return db.execute("""SELECT g.exercise AS id,e.name,g.mode FROM police.agency g
        JOIN police.exercise e ON e.id=g.exercise WHERE g.exercise IN (
            SELECT agency FROM custody.facility_staff WHERE subject=%s UNION
            SELECT a.exercise FROM police.staff_account a JOIN police.seat s ON (s.exercise,s.actor)=(a.exercise,a.actor)
            WHERE a.subject=%s AND s.role='officer') ORDER BY e.name,g.exercise""",(subject,subject)).fetchall()


def incident_options(db, agency, subject):
    return db.execute("""SELECT DISTINCT c.id,c.title FROM police.call c
        JOIN police.staff_account a ON a.exercise=c.exercise JOIN police.seat s ON (s.exercise,s.actor)=(a.exercise,a.actor)
        JOIN police.duty_shift d ON (d.exercise,d.actor)=(a.exercise,a.actor) AND d.ended IS NULL
        WHERE c.exercise=%s AND a.subject=%s AND s.role='officer' AND NOT EXISTS
        (SELECT FROM police.event e WHERE (e.exercise,e.call)=(c.exercise,c.id) AND e.kind='Closed')
        AND (EXISTS (SELECT FROM police.assignment x JOIN police.unit u ON (u.exercise,u.name)=(x.exercise,x.unit)
             WHERE (x.exercise,x.call)=(c.exercise,c.id) AND u.officer=a.actor AND x.state<>'Cleared')
             OR EXISTS (SELECT FROM police.event e WHERE (e.exercise,e.call)=(c.exercise,c.id)
                 AND e.actor=a.actor AND e.kind='Field initiated')) ORDER BY c.id""",(agency,subject)).fetchall()


def configure(db, agency, facilities_data):
    """Add facility desks during authenticated agency provisioning, including safe retries."""
    for row in facilities_data:
        name = detail(row,"facility",160)
        subject = detail(row,"subject",160)
        facility = db.execute("""INSERT INTO custody.facility(agency,id,name) VALUES(%s,gen_random_uuid(),%s)
            ON CONFLICT DO NOTHING RETURNING id""",(agency,name)).fetchone()
        if not facility:
            facility = db.execute("SELECT id FROM custody.facility WHERE agency=%s AND name=%s",(agency,name)).fetchone()
        db.execute("""INSERT INTO custody.facility_staff(agency,facility,subject)
            VALUES(%s,%s,%s) ON CONFLICT DO NOTHING""",(agency,facility["id"],subject))


def episodes(db, agency, subject):
    return db.execute("""SELECT r.id,r.person,r.incident,r.facility,r.order_ref,r.referred_by,
        a.accepted AS admitted, a.reason AS admission_reason, o.responsible,o.released_at,
        CASE WHEN movement.recorded_at>l.committed_at THEN 'Fleet · '||movement.kind ELSE l.kind END AS last_action,
        greatest(movement.recorded_at,l.committed_at) AS last_at,
        t.id AS transfer,t.sender,t.receiver,t.reason AS transfer_reason,tr.accepted AS job_accepted,tr.reason AS job_reason,
        tr.job AS transport_job,progress.kind AS transport_stage,back.job AS returning_job
        FROM custody.referral r LEFT JOIN custody.admission a ON (a.agency,a.referral)=(r.agency,r.id)
        LEFT JOIN custody.custody_responsibility o ON (o.agency,o.episode)=(r.agency,r.id)
        LEFT JOIN LATERAL (SELECT e.kind,e.committed_at FROM custody.transition_event e
            WHERE (e.agency,e.episode)=(r.agency,r.id) ORDER BY e.committed_at DESC,e.id LIMIT 1) l ON true
        LEFT JOIN LATERAL (SELECT j.kind,j.recorded_at FROM custody.transfer x
            JOIN webos_fleet.custody_progress j ON (j.agency,j.transfer)=(x.agency,x.id)
            WHERE (x.agency,x.episode)=(r.agency,r.id) ORDER BY j.recorded_at DESC LIMIT 1) movement ON true
        LEFT JOIN LATERAL (SELECT x.* FROM custody.transfer x WHERE (x.agency,x.episode)=(r.agency,r.id)
            AND NOT EXISTS (SELECT FROM custody.transfer_decision d WHERE (d.agency,d.transfer)=(x.agency,x.id))
            ORDER BY x.requested_at DESC LIMIT 1) t ON true
        LEFT JOIN custody.transport_receipt tr ON tr.event_id=t.id
        LEFT JOIN webos_fleet.custody_progress progress ON (progress.agency,progress.transfer)=(t.agency,t.id)
        LEFT JOIN LATERAL (SELECT j.job FROM custody.transfer refused
            JOIN custody.transfer_decision d ON (d.agency,d.transfer)=(refused.agency,refused.id)
            JOIN webos_fleet.custody_progress j ON (j.agency,j.transfer)=(refused.agency,refused.id)
            WHERE (refused.agency,refused.episode)=(r.agency,r.id) AND NOT d.accepted
              AND j.kind IN ('collected','arrived') LIMIT 1) back ON true
        WHERE r.agency=%s AND (r.referred_by=%s OR EXISTS (
            SELECT FROM custody.facility_staff f WHERE f.agency=r.agency AND f.subject=%s AND
            (f.facility=r.facility OR EXISTS (SELECT FROM custody.transfer x
                WHERE (x.agency,x.episode)=(r.agency,r.id) AND f.facility=x.receiver))))
        ORDER BY r.referred_at DESC,r.id""",(agency,subject,subject)).fetchall()


def history(db, agency, episode, full):
    where = "" if full else " AND kind IN ('Refer','Admit','Decline admission','Request transfer','Accept transfer','Refuse transfer','Release')"
    return db.execute("""SELECT kind,committed_at,result FROM custody.transition_event
        WHERE agency=%s AND episode=%s"""+where+" ORDER BY committed_at,id",(agency,episode)).fetchall()


def state(db, agency, subject):
    sites=facilities(db,agency,subject)
    staff={s["id"] for s in sites if s["staffed"]}
    rows=episodes(db,agency,subject)
    for row in rows:
        responsible=row["responsible"]
        row["history"]=history(db,agency,row["id"],responsible in staff)
        if responsible in staff:
            row["items"]=db.execute("""SELECT i.id,i.description,r.receipt FROM custody.held_item i
                LEFT JOIN custody.item_return r ON (r.agency,r.episode,r.item)=(i.agency,i.episode,i.id)
                WHERE i.agency=%s AND i.episode=%s ORDER BY i.received_at,i.id""",(agency,row["id"])).fetchall()
        if row["released_at"]:
            row["outstanding"]="Released"
        elif row["admitted"] is None:
            row["outstanding"]="Receiving facility to verify admission authority"
        elif not row["admitted"]:
            row["outstanding"]="Admission declined"
        elif row["returning_job"]:
            row["outstanding"]="Fleet driver to return the person to the sending facility"
        elif row["transfer"]:
            row["outstanding"]=("Logistics to acknowledge transport" if row["job_accepted"] is None else
                "Receiving facility to decline transfer after Logistics rejection" if not row["job_accepted"] else
                "Assigned Fleet driver to confirm collection" if row["transport_stage"]=="assigned" else
                "Assigned Fleet driver to confirm arrival" if row["transport_stage"]=="collected" else
                "Receiving facility to verify arrival and decide transfer")
        else:
            row["outstanding"]="Responsible facility to manage placement, property and release"
    incidents=incident_options(db,agency,subject)
    orders=db.execute("""SELECT o.id,o.incident,o.person,o.episode,o.purpose FROM webos_legal.custody_order_directory o
        WHERE o.agency=%s AND ((o.purpose='admission' AND o.incident=ANY(%s::int[])) OR
            (o.purpose='release' AND o.episode=ANY(%s::uuid[]))) AND NOT EXISTS (
            SELECT FROM custody.order_use u WHERE (u.agency,u.order_ref)=(o.agency,o.id))
        ORDER BY o.incident,o.expires,o.id""",(agency,[i["id"] for i in incidents],
        [r["id"] for r in rows if r["responsible"] in staff])).fetchall()
    return dict(facilities=sites,incidents=incidents,episodes=rows,orders=orders)


def verify(db, agency, row, order, purpose, actor):
    revision=db.execute("SELECT custody.verify_decision(%s,%s,%s,%s,%s,%s,%s) AS revision",
                        (agency,row["person"],order,purpose,row["incident"],row["id"] if purpose=="release" else None,actor)).fetchone()["revision"]
    require(revision,"The issuing authority has not verified this "+purpose+" order for this person.")
    consumed=db.execute("""INSERT INTO custody.order_use(agency,order_ref,episode,purpose) VALUES(%s,%s,%s,%s)
        ON CONFLICT DO NOTHING RETURNING order_ref""",(agency,order,row["id"],purpose)).fetchone()
    require(consumed,"This order has already been used.")
    return revision


def transition(db, agency, subject, action, data, key):
    sites=facilities(db,agency,subject)
    staff={s["id"] for s in sites if s["staffed"]}
    if action=="Refer":
        incident=int(data["incident"])
        require(any(i["id"]==incident for i in incident_options(db,agency,subject)),"Select your active field incident.")
        person=detail(data,"person",160)
        facility=identifier(data.get("facility"))
        require(facility in {s["id"] for s in sites},"Choose a facility in this agency.")
        require(person.startswith("user:"),"Choose a WorldOS person account.")
        db.execute("""INSERT INTO custody.referral(agency,id,incident,person,facility,order_ref,referred_by)
            VALUES(%s,%s,%s,%s,%s,%s,%s)""",(agency,key,incident,person,facility,identifier(data["order"]),subject))
        return key,{"facility":str(facility)}
    episode=identifier(data.get("episode"))
    row=next((r for r in episodes(db,agency,subject) if r["id"]==episode),None)
    require(row,"Choose a referral available to your desk.")
    base=(agency,episode)
    if action in ("Admit","Decline admission"):
        require(row["facility"] in staff and row["admitted"] is None,"This referral requires the receiving facility.")
        accepted=action=="Admit"
        revision=None
        if accepted:
            revision=verify(db,agency,row,row["order_ref"],"admission",subject)
            require(not db.execute("""SELECT 1 FROM custody.custody_responsibility
                WHERE agency=%s AND person=%s AND released_at IS NULL""",(agency,row["person"])).fetchone(),
                "This person already has an open episode in the agency.")
        reason=detail(data,"reason")
        db.execute("""INSERT INTO custody.admission(agency,referral,accepted,decision_by,reason,authority_revision)
            VALUES(%s,%s,%s,%s,%s,%s)""",base+(accepted,subject,reason,revision))
        return episode,dict(reason=reason,authority=revision)
    require(row["admitted"] and not row["released_at"],"Choose an open admission.")
    owner=row["responsible"]
    if action in ("Accept transfer","Refuse transfer"):
        transfer=identifier(data.get("transfer"))
        require(transfer==row["transfer"] and row["receiver"] in staff and owner==row["sender"],
                "Choose the current offer addressed to your facility.")
        accept=action=="Accept transfer"
        job=revision=None
        if accept:
            arrival=db.execute("SELECT * FROM custody.arrived_transport(%s,%s,%s,%s)",
                               (agency,transfer,owner,row["receiver"])).fetchone()
            require(arrival and row["job_accepted"] and arrival["job"]==row["transport_job"] and arrival["revision"],
                    "Logistics must confirm arrival for this transport job.")
            job,revision=arrival["job"],arrival["revision"]
        reason=detail(data,"reason")
        db.execute("""INSERT INTO custody.transfer_decision(agency,transfer,accepted,decision_by,reason,transport_job,transport_revision)
            VALUES(%s,%s,%s,%s,%s,%s,%s)""",(agency,transfer,accept,subject,reason,job,revision))
        return episode,dict(reason=reason,facility=str(row["receiver"]),transfer=str(transfer))
    require(owner in staff,"Only the responsible facility can do that.")
    if action in ("Release","Request transfer"):
        require(not row["returning_job"],"Fleet must confirm return to the sending facility.")
    if action=="Request transfer":
        receiver=identifier(data.get("receiver"))
        require(not row["transfer"],"An outstanding transfer already needs a decision.")
        require(receiver!=owner and any(s["id"]==receiver for s in sites),"Choose another facility in this agency.")
        reason=detail(data,"reason")
        db.execute("""INSERT INTO custody.transfer(agency,id,episode,sender,receiver,requested_by,reason)
            VALUES(%s,%s,%s,%s,%s,%s,%s)""",(agency,key,episode,owner,receiver,subject,reason))
        return episode,dict(sender=str(owner),receiver=str(receiver),reason=reason)
    if action=="Release":
        require(not row["transfer"],"Resolve the outstanding transfer before release.")
        require(not db.execute("""SELECT 1 FROM custody.held_item i WHERE agency=%s AND episode=%s AND NOT EXISTS
            (SELECT FROM custody.item_return r WHERE (r.agency,r.episode,r.item)=(i.agency,i.episode,i.id))""",base).fetchone(),
            "Account for every held item before release.")
        order=identifier(data.get("order"))
        revision=verify(db,agency,row,order,"release",subject)
        db.execute("""INSERT INTO custody.discharge(agency,episode,facility,order_ref,authority_revision,released_by)
            VALUES(%s,%s,%s,%s,%s,%s)""",base+(owner,order,revision,subject))
        return episode,dict(facility=str(owner),authority=revision)
    if action=="Assign housing":
        housing=detail(data,"housing",160)
        db.execute("""INSERT INTO custody.placement(agency,episode,id,facility,housing,assigned_by)
            VALUES(%s,%s,%s,%s,%s,%s)""",base+(key,owner,housing,subject))
        return episode,dict(housing=housing,facility=str(owner))
    if action=="Receive item":
        description=detail(data,"description",250)
        db.execute("""INSERT INTO custody.held_item(agency,episode,id,description,received_by)
            VALUES(%s,%s,%s,%s,%s)""",base+(key,description,subject))
        return episode,dict(item=str(key),description=description)
    if action=="Return item":
        item=identifier(data.get("item"))
        receipt=detail(data,"receipt",250)
        db.execute("""INSERT INTO custody.item_return(agency,episode,item,returned_by,receipt)
            VALUES(%s,%s,%s,%s,%s)""",base+(item,subject,receipt))
        return episode,dict(item=str(item),receipt=receipt)
    if action=="Record visit":
        visitor=detail(data,"visitor",160)
        db.execute("""INSERT INTO custody.visit(agency,episode,id,facility,visitor,recorded_by)
            VALUES(%s,%s,%s,%s,%s,%s)""",base+(key,owner,visitor,subject))
        return episode,dict(visitor=visitor)
    raise ValueError("Unknown custody command.")


def operate(db, subject, request):
    operation=request["operation"]
    available=desks(db,subject)
    if operation=="desks":
        return {"desks":available}
    agency=identifier(request.get("agency"))
    if not any(d["id"]==agency for d in available):
        raise PermissionError("This account has no desk in the selected agency.")
    if operation=="state":
        return state(db,agency,subject)
    require(operation=="command","Unknown custody operation.")
    action,data,key=request["action"],request["data"],identifier(request.get("mutation"))
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,0))",(str(agency),))
    previous=db.execute("SELECT actor,kind,request,result FROM custody.transition_event WHERE agency=%s AND id=%s",(agency,key)).fetchone()
    if previous:
        require((previous["actor"],previous["kind"],previous["request"])==(subject,action,data),"This command ID has different details.")
        return previous["result"]
    episode,result=transition(db,agency,subject,action,data,key)
    db.execute("""INSERT INTO custody.transition_event(id,agency,episode,actor,kind,request,result)
        VALUES(%s,%s,%s,%s,%s,%s,%s)""",(key,agency,episode,subject,action,Jsonb(data),Jsonb(result)))
    return result
