from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from .database import get_db
from .models import User
from .security import decode_access_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)) -> User:
    username = decode_access_token(token)
    if not username:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    user = db.query(User).filter(User.username == username).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    return user


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Super admin access required")
    return user


def require_operator(user: User = Depends(get_current_user)) -> User:
    if user.role not in ("admin", "operator"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operator access required",
        )
    return user


def require_alert_manage(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role == "admin":
        return user
    from .settings_service import effective_permissions

    if not effective_permissions(db, user.role).get("alerts_manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Alert triage is not enabled for your role",
        )
    return user


def require_devices_manage(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role == "admin":
        return user
    from .settings_service import effective_permissions

    if not effective_permissions(db, user.role).get("devices_manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Device management is not enabled for your role",
        )
    return user


def require_noc_board_manage(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role == "admin":
        return user
    from .settings_service import effective_permissions

    if not effective_permissions(db, user.role).get("noc_board_manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="NOC board editing is not enabled for your role",
        )
    return user


def require_settings_manage(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> User:
    if user.role == "admin":
        return user
    from .settings_service import effective_permissions

    if not effective_permissions(db, user.role).get("settings_manage"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Settings editing is not enabled for your role",
        )
    return user
