from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user
from ..models import User, utcnow
from ..schemas import LoginResponse
from ..security import create_access_token, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=LoginResponse)
def login(form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == form.username).first()
    if not user or not verify_password(form.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid username or password")
    user.last_login_at = utcnow()
    db.commit()
    token, expires_in = create_access_token(user.username)
    return LoginResponse(
        access_token=token,
        expires_in=expires_in,
        username=user.username,
        full_name=user.full_name,
        role=user.role,
    )


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {
        "username": user.username,
        "full_name": user.full_name,
        "role": user.role,
        "last_login_at": user.last_login_at.isoformat() + "Z" if user.last_login_at else None,
    }
