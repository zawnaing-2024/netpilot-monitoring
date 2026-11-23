from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.orm import Session

from ..database import get_db
from ..deps import get_current_user, require_admin
from ..models import User
from ..security import hash_password

router = APIRouter(prefix="/api/users", tags=["users"], dependencies=[Depends(require_admin)])

ROLES = ("admin", "operator", "networkadmin", "viewer")


class UserCreate(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    full_name: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=255)
    password: str = Field(min_length=8, max_length=72)
    role: str = "viewer"

    @field_validator("username")
    @classmethod
    def clean_username(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned or " " in cleaned:
            raise ValueError("Username cannot be empty or contain spaces")
        return cleaned

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str) -> str:
        return _clean_email(value)

    @field_validator("role")
    @classmethod
    def valid_role(cls, value: str) -> str:
        if value not in ROLES:
            raise ValueError("Role must be admin, operator, networkadmin or viewer")
        return value


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    email: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, min_length=8, max_length=72)
    role: str | None = None

    @field_validator("email")
    @classmethod
    def clean_email(cls, value: str | None) -> str | None:
        return None if value is None else _clean_email(value)

    @field_validator("role")
    @classmethod
    def valid_role(cls, value: str | None) -> str | None:
        if value is not None and value not in ROLES:
            raise ValueError("Role must be admin, operator, networkadmin or viewer")
        return value


def _clean_email(value: str) -> str:
    cleaned = value.strip()
    if cleaned:
        local, _, domain = cleaned.partition("@")
        if not local or not domain or "@" in domain or any(ch.isspace() for ch in cleaned):
            raise ValueError("Enter a valid email address")
    return cleaned


def _serialize(user: User) -> dict:
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "email": user.email,
        "role": user.role,
        "created_at": user.created_at.isoformat() + "Z" if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() + "Z" if user.last_login_at else None,
    }


def _admin_count(db: Session, exclude_id: int | None = None) -> int:
    query = db.query(User).filter(User.role == "admin")
    if exclude_id is not None:
        query = query.filter(User.id != exclude_id)
    return query.count()


@router.get("")
def list_users(db: Session = Depends(get_db)):
    users = db.query(User).order_by(User.role.asc(), User.username.asc()).all()
    return [_serialize(user) for user in users]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_user(payload: UserCreate, db: Session = Depends(get_db)):
    exists = db.query(User).filter(User.username == payload.username).first()
    if exists:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="That username is already taken")
    user = User(
        username=payload.username,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        email=payload.email,
        role=payload.role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _serialize(user)


@router.put("/{user_id}")
def update_user(user_id: int, payload: UserUpdate, db: Session = Depends(get_db)):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if payload.role is not None and payload.role != user.role:
        if user.role == "admin" and _admin_count(db, exclude_id=user.id) == 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This is the last super admin; promote another user first",
            )
        user.role = payload.role
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.email is not None:
        user.email = payload.email
    if payload.password is not None:
        user.password_hash = hash_password(payload.password)
    db.commit()
    db.refresh(user)
    return _serialize(user)


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current: User = Depends(get_current_user),
):
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if user.id == current.id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="You cannot delete your own account")
    if user.role == "admin" and _admin_count(db, exclude_id=user.id) == 0:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This is the last super admin; promote another user first",
        )
    db.delete(user)
    db.commit()
