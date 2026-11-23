from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User
from ..settings_service import effective_permissions

router = APIRouter(prefix="/api", tags=["permissions"], dependencies=[Depends(get_current_user)])


@router.get("/permissions")
def my_permissions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return {"role": user.role, "permissions": effective_permissions(db, user.role)}
