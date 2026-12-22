export type SupportTicket={
  id:string,title:string,body:string,createdAt:number,member?:string,
  reply:string|null,repliedAt:number|null,unread?:number
}
export type TicketPage={rows:SupportTicket[],page:number,pages:number,total:number}
