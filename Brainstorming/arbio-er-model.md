```mermaid
erDiagram
    CITY ||--o{ PROPERTY : contains
    PROPERTY ||--o{ BUILDING : contains
    BUILDING ||--o{ UNIT : contains
    UNIT ||--o{ EQUIPMENT_OR_AMENITY : lists
    UNIT ||--o{ RESERVATION : booked_for
    RESERVATION ||--|| BOOKING_GUEST : embeds
    RESERVATION ||--o{ CONVERSATION : has
    CONVERSATION ||--o{ MESSAGE : contains
    UNIT ||--o{ JOB : scheduled_for
    RESERVATION o|--o{ JOB : optionally_references
    JOB ||--o{ JOB_ASSIGNEE : names
    PERSON o|--o{ PERSON : parent_of

    CITY {
        string resourceId PK
        string pmsId UK
        string city
        string country
    }

    PROPERTY {
        string resourceId PK
        string pmsId UK
        string parent FK "CITY.pmsId"
        object profile
    }

    BUILDING {
        string resourceId PK
        string pmsId UK
        string parent FK "PROPERTY.pmsId"
        object profile
    }

    UNIT {
        string resourceId PK
        string pmsId UK
        string parent FK "BUILDING.pmsId"
        string sku
        object profile "Unit number, layout, Wi-Fi and facilities"
    }

    EQUIPMENT_OR_AMENITY {
        string resourceId PK
        string type
        string name
        string status
        string location
    }

    RESERVATION {
        string resourceId PK
        string unitResourceId FK
        string externalId
        string channelReservationId
        string channelName
        string lifecycleState
        string paymentState
        date arrivalDate
        date departureDate
        string checkInTime
        string checkOutTime
        object pricing
    }

    BOOKING_GUEST {
        string fullName
        string preferredLanguage
        object identity
        object composition
    }

    CONVERSATION {
        string id PK
        string reservationResourceId FK
        string source
        string externalId
        datetime latestActivityAt
    }

    MESSAGE {
        string id PK
        string conversationId FK
        string sentBy "Display name or automation label"
        boolean isIncoming
        boolean isAutomation
        datetime date
        string body
    }

    JOB {
        int jobId PK
        string unitResourceId FK
        string reservationResourceId FK "Nullable"
        string department
        string status
        date scheduledDate "Nullable"
        string scheduledTime
        datetime finishedAt
    }

    JOB_ASSIGNEE {
        string assigneeName "Entry in JOB.assignees"
    }

    PERSON {
        string _id PK
        string parent FK "Nullable PEOPLE._id"
        string type "Team, Employee, Cleaner, Technician, Owner, Tool, System"
        string name
        object attributes
    }
```
