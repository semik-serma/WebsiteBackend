import mongoose from 'mongoose';

const Registerschema=new mongoose.Schema({
    firstname:{type:String},
    lastname:{type:String},
    email:{type:String,unique:true,required:true},
    password:{type:String},
    role:{type:String,default:'USER',enum:['ADMIN','USER'],uppercase:true},
    lastSeen:{type:Date},
    googleId:{type:String},
    avatar:{type:String},
    authProvider:{type:String,default:'local',enum:['local','google']}
})
Registerschema.index({ googleId: 1 }, { unique: true, sparse: true, name: 'googleId_unique' })
const User=mongoose.model('User',Registerschema)

export default User
