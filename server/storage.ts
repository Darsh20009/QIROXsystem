import {
  type User, type InsertUser, type Service, type InsertService,
  type Order, type InsertOrder, type Project, type InsertProject,
  type Task, type InsertTask, type Message, type InsertMessage,
  type Attendance, type InsertAttendance, type ProjectVault, type InsertProjectVault,
  type ProjectMember, type InsertProjectMember,
  type News, type InsertNews, type Job, type InsertJob, type Application, type InsertApplication,
  type SectorTemplate, type InsertSectorTemplate, type PricingPlan, type InsertPricingPlan,
  type Partner, type InsertPartner,
  type ModificationRequest, type InsertModificationRequest,
  type QiroxProduct, type InsertQiroxProduct, type Cart, type CartItem, type OrderSpecs
} from "@shared/schema";
import {
  UserModel, ServiceModel, OrderModel, ProjectModel, TaskModel, MessageModel, AttendanceModel, ProjectVaultModel, ProjectMemberModel,
  NewsModel, JobModel, ApplicationModel, SectorTemplateModel, PricingPlanModel, PartnerModel, ModificationRequestModel,
  QiroxProductModel, CartModel, OrderSpecsModel, ProjectSubscriptionModel
} from "./models";
import { getEffectiveProjectSubscription, serializeProjectSubscription, serializeProjectSubscriptionRenewalRequest } from "./project-subscriptions";

const PROJECT_CREDENTIAL_FIELDS = [
  "githubDeployToken",
  "githubToken",
  "githubAccessToken",
  "githubCredential",
  "accessToken",
  "deployToken",
] as const;

function projectResponseValue(project: any): Record<string, any> {
  const value = { ...(project.toObject ? project.toObject() : project) };
  for (const field of PROJECT_CREDENTIAL_FIELDS) delete value[field];
  return value;
}

export interface IStorage {
  // Users
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  getUsers(): Promise<User[]>;
  createUser(user: InsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<InsertUser>): Promise<User | undefined>;
  deleteUser(id: string): Promise<boolean>;

  // Attendance
  getAttendance(userId: string): Promise<Attendance[]>;
  createAttendance(attendance: InsertAttendance): Promise<Attendance>;
  updateAttendance(id: string, updates: Partial<InsertAttendance>): Promise<Attendance>;
  getLatestAttendance(userId: string): Promise<Attendance | undefined>;

  // Services
  getServices(): Promise<Service[]>;
  getService(id: string): Promise<Service | undefined>;
  createService(service: InsertService): Promise<Service>;
  updateService(id: string, updates: Partial<InsertService>): Promise<Service>;
  deleteService(id: string): Promise<void>;

  // Orders
  getOrders(userId?: string): Promise<Order[]>;
  getOrdersWithUsers(filter?: Record<string, unknown>): Promise<any[]>;
  getOrderWithUser(id: string): Promise<any | undefined>;
  createOrder(order: InsertOrder): Promise<Order>;
  updateOrder(id: string, updates: Partial<InsertOrder>): Promise<Order>;

  // Projects
  getProjects(userId?: string, role?: string): Promise<Project[]>;
  getProject(id: string): Promise<Project | undefined>;
  updateProject(id: string, updates: Partial<InsertProject>): Promise<Project>;

  // Tasks
  getTasks(projectId: string, parentId?: string): Promise<Task[]>;
  createTask(task: InsertTask): Promise<Task>;
  updateTask(id: string, updates: Partial<InsertTask>): Promise<Task>;

  // Messages
  getMessages(projectId: string): Promise<Message[]>;
  createMessage(message: InsertMessage): Promise<Message>;

  // Project Vault
  getVaultItems(projectId: string): Promise<ProjectVault[]>;
  createVaultItem(item: InsertProjectVault): Promise<ProjectVault>;
  updateVaultItem(id: string, updates: Partial<InsertProjectVault>): Promise<ProjectVault>;

  // Project Members
  getProjectMembers(projectId: string): Promise<ProjectMember[]>;
  addProjectMember(member: InsertProjectMember): Promise<ProjectMember>;

  // News CMS
  getNews(): Promise<News[]>;
  createNews(news: InsertNews): Promise<News>;
  updateNews(id: string, updates: Partial<InsertNews>): Promise<News>;
  deleteNews(id: string): Promise<void>;

  // Recruitment
  getJobs(): Promise<Job[]>;
  createJob(job: InsertJob): Promise<Job>;
  updateJob(id: string, updates: Partial<InsertJob>): Promise<Job>;
  deleteJob(id: string): Promise<void>;
  getApplications(jobId?: string): Promise<Application[]>;
  createApplication(application: InsertApplication): Promise<Application>;
  updateApplication(id: string, updates: Partial<InsertApplication>): Promise<Application>;

  // Sector Templates
  getSectorTemplates(): Promise<SectorTemplate[]>;
  getSectorTemplate(id: string): Promise<SectorTemplate | undefined>;
  getSectorTemplateBySlug(slug: string): Promise<SectorTemplate | undefined>;
  createSectorTemplate(template: InsertSectorTemplate): Promise<SectorTemplate>;
  updateSectorTemplate(id: string, updates: Partial<InsertSectorTemplate>): Promise<SectorTemplate>;
  deleteSectorTemplate(id: string): Promise<void>;

  // Pricing Plans
  getPricingPlans(): Promise<PricingPlan[]>;
  getPricingPlan(id: string): Promise<PricingPlan | undefined>;
  createPricingPlan(plan: InsertPricingPlan): Promise<PricingPlan>;
  updatePricingPlan(id: string, updates: Partial<InsertPricingPlan>): Promise<PricingPlan>;
  deletePricingPlan(id: string): Promise<void>;

  // Partners
  getPartners(): Promise<Partner[]>;
  getAllPartners(): Promise<Partner[]>;
  createPartner(partner: InsertPartner): Promise<Partner>;
  updatePartner(id: string, updates: Partial<InsertPartner>): Promise<Partner>;
  deletePartner(id: string): Promise<void>;

  // Modification Requests
  getModificationRequests(userId?: string): Promise<ModificationRequest[]>;
  createModificationRequest(data: InsertModificationRequest): Promise<ModificationRequest>;
  updateModificationRequest(id: string, data: Partial<InsertModificationRequest>): Promise<ModificationRequest>;
  deleteModificationRequest(id: string): Promise<void>;

  // Qirox Products
  getQiroxProducts(filters?: { category?: string; serviceSlug?: string; active?: boolean }): Promise<QiroxProduct[]>;
  getQiroxProduct(id: string): Promise<QiroxProduct | undefined>;
  createQiroxProduct(product: InsertQiroxProduct): Promise<QiroxProduct>;
  updateQiroxProduct(id: string, updates: Partial<InsertQiroxProduct>): Promise<QiroxProduct>;
  deleteQiroxProduct(id: string): Promise<void>;

  // Cart
  getCart(userId: string): Promise<Cart | undefined>;
  upsertCartItem(userId: string, item: CartItem): Promise<Cart>;
  removeCartItem(userId: string, itemId: string): Promise<Cart>;
  updateCartItem(userId: string, itemId: string, qty: number): Promise<Cart>;
  clearCart(userId: string): Promise<void>;
  applyCoupon(userId: string, couponCode: string, discount: number): Promise<Cart>;

  // Order Specs
  getOrderSpecs(orderId: string): Promise<OrderSpecs | undefined>;
  upsertOrderSpecs(orderId: string, data: Partial<OrderSpecs>): Promise<OrderSpecs>;
}

export class MongoStorage implements IStorage {
  async getTasks(projectId: string, parentId?: string): Promise<Task[]> {
    const query = parentId ? { projectId, parentId } : { projectId, parentId: { $exists: false } };
    const tasks = await TaskModel.find(query);
    return tasks.map(t => ({ ...t.toObject(), id: t._id.toString() })) as any;
  }

  async getProjectMembers(projectId: string): Promise<ProjectMember[]> {
    const members = await ProjectMemberModel.find({ projectId }).populate('userId', 'fullName email username role');
    return members.map(m => ({ ...m.toObject(), id: m._id.toString() })) as any;
  }

  async addProjectMember(member: InsertProjectMember): Promise<ProjectMember> {
    const newMember = await ProjectMemberModel.create(member);
    return { ...newMember.toObject(), id: newMember._id.toString() } as any;
  }

  async getUser(id: string): Promise<User | undefined> {
    const user = await UserModel.findById(id);
    return user ? { ...user.toObject(), id: user._id.toString() } : undefined as any;
  }

  async getUserByUsername(identifier: string): Promise<User | undefined> {
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
    const isPhone = /^[\+\d][\d\s\-]{6,}$/.test(identifier.replace(/\s/g, ""));
    let query: any = { username: { $regex: new RegExp(`^${identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } };
    if (isEmail) {
      query = { email: { $regex: new RegExp(`^${identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } };
    } else if (isPhone) {
      const normalized = identifier.replace(/[\s\-]/g, "");
      // Match exact number OR numbers ending with the digits (handles local format without country code)
      const endsWith = new RegExp(`${normalized.replace(/\+/g, "\\+")}$`);
      query = { $or: [
        { phone: normalized },
        { whatsappNumber: normalized },
        { phone: { $regex: endsWith } },
        { whatsappNumber: { $regex: endsWith } }
      ]};
    }
    const user = await UserModel.findOne(query);
    return user ? { ...user.toObject(), id: user._id.toString() } : undefined as any;
  }

  async getUsers(): Promise<User[]> {
    const users = await UserModel.find().lean();
    return users.map(u => ({ ...u, id: u._id.toString() })) as any;
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const data: any = { ...insertUser };
    if (data.role && data.role !== "client" && !data.employeeCode) {
      const last = await UserModel.findOne({ employeeCode: { $regex: /^EMP-\d+$/ } })
        .sort({ employeeCode: -1 })
        .select("employeeCode")
        .lean();
      const lastNum = last && (last as any).employeeCode
        ? parseInt(String((last as any).employeeCode).replace("EMP-", ""), 10) || 0
        : 0;
      data.employeeCode = `EMP-${String(lastNum + 1).padStart(3, "0")}`;
    }
    const user = await UserModel.create(data);
    return { ...user.toObject(), id: user._id.toString() } as any;
  }

  async updateUser(id: string, updates: Partial<InsertUser>): Promise<User | undefined> {
    const user = await UserModel.findByIdAndUpdate(id, updates, { new: true });
    if (!user) return undefined;
    return { ...user.toObject(), id: user._id.toString() } as any;
  }

  async deleteUser(id: string): Promise<boolean> {
    const deleted = await UserModel.findOneAndDelete({ _id: id }).select("_id").lean();
    return Boolean(deleted);
  }

  async getAttendance(userId: string): Promise<Attendance[]> {
    const attendances = await AttendanceModel.find({ userId });
    return attendances.map(a => ({ ...a.toObject(), id: a._id.toString() })) as any;
  }

  async createAttendance(attendance: InsertAttendance): Promise<Attendance> {
    const newAttendance = await AttendanceModel.create(attendance);
    return { ...newAttendance.toObject(), id: newAttendance._id.toString() } as any;
  }

  async updateAttendance(id: string, updates: Partial<InsertAttendance>): Promise<Attendance> {
    const attendance = await AttendanceModel.findByIdAndUpdate(id, updates, { new: true });
    if (!attendance) throw new Error("Record not found");
    return { ...attendance.toObject(), id: attendance._id.toString() } as any;
  }

  async getLatestAttendance(userId: string): Promise<Attendance | undefined> {
    const attendance = await AttendanceModel.findOne({ userId }).sort({ checkIn: -1 });
    return attendance ? { ...attendance.toObject(), id: attendance._id.toString() } : undefined as any;
  }

  async getServices(): Promise<Service[]> {
    const services = await ServiceModel.find();
    return services.map(s => ({ ...s.toObject(), id: s._id.toString() })) as any;
  }

  async getService(id: string): Promise<Service | undefined> {
    const service = await ServiceModel.findById(id);
    return service ? { ...service.toObject(), id: service._id.toString() } : undefined as any;
  }

  async createService(service: InsertService): Promise<Service> {
    const newService = await ServiceModel.create(service);
    return { ...newService.toObject(), id: newService._id.toString() } as any;
  }

  async updateService(id: string, updates: Partial<InsertService>): Promise<Service> {
    const service = await ServiceModel.findByIdAndUpdate(id, updates, { new: true });
    if (!service) throw new Error("Record not found");
    return { ...service.toObject(), id: service._id.toString() } as any;
  }

  async deleteService(id: string): Promise<void> {
    await ServiceModel.findByIdAndDelete(id);
  }

  async getOrders(userId?: string): Promise<Order[]> {
    const query = userId ? { userId, archivedAt: null } : { archivedAt: null };
    const orders = await OrderModel.find(query);
    return orders.map(o => ({ ...o.toObject(), id: o._id.toString() })) as any;
  }

  async getOrdersWithUsers(filter: Record<string, unknown> = {}): Promise<any[]> {
    // The legacy API response is an array capped at 500 orders. Keep this
    // aligned with its compatibility contract so older clients cannot trigger
    // an unbounded full-collection read; paginated clients use the page API.
    const orders = await OrderModel.find(filter)
      .sort({ createdAt: -1 })
      .limit(500)
      .populate('userId', 'fullName email phone username taxNumber organizationName commercialRegistration nationalAddress address city')
      .lean();
    return orders.map((o: any) => ({ ...o, id: o._id.toString(), client: o.userId }));
  }

  async getOrderWithUser(id: string): Promise<any | undefined> {
    try {
      const order = await OrderModel.findById(id).populate('userId', 'fullName email phone username taxNumber organizationName commercialRegistration nationalAddress address city').lean();
      if (!order) return undefined;
      const o = order as any;
      return { ...o, id: o._id.toString(), client: o.userId };
    } catch { return undefined; }
  }

  async createOrder(order: InsertOrder): Promise<Order> {
    const newOrder = await OrderModel.create(order);
    return { ...newOrder.toObject(), id: newOrder._id.toString() } as any;
  }

  async updateOrder(id: string, updates: Partial<InsertOrder>): Promise<Order> {
    const order = await OrderModel.findByIdAndUpdate(id, updates, { new: true });
    if (!order) throw new Error("Record not found");
    return { ...order.toObject(), id: order._id.toString() } as any;
  }

  async getProjects(userId?: string, role?: string): Promise<Project[]> {
    let query: any = {};
    if (userId) {
      if (role === 'client') {
        query = { clientId: userId };
      } else if (role === 'admin' || role === 'owner') {
        query = {}; // admins/owners see all projects
      } else {
        // employees only see projects where they are the manager OR a project member
        const memberEntries = await ProjectMemberModel.find({ userId }).select("projectId").lean();
        const memberProjectIds = memberEntries.map((m: any) => m.projectId);
        query = { $or: [{ managerId: userId }, { _id: { $in: memberProjectIds } }] };
      }
    }
    const projects = await ProjectModel.find(query).populate("orderId", "serviceType sector businessName planTier notes totalAmount items planPeriod planSegment").populate("managerId", "username fullName").sort({ createdAt: -1 });
    const projectIds = projects.map(project => project._id);
    const [subscriptions, renewalRequests] = await Promise.all([
      ProjectSubscriptionModel.find({ projectId: { $in: projectIds } }).lean(),
      (await import("./models")).ProjectSubscriptionRenewalRequestModel.find({ projectId: { $in: projectIds } }).sort({ createdAt: -1 }).lean(),
    ]);
    const subscriptionsByProject = new Map(
      subscriptions.map(subscription => [String(subscription.projectId), serializeProjectSubscription(subscription)]),
    );
    const renewalRequestsByProject = new Map<string, any>();
    for (const request of renewalRequests) {
      const key = String(request.projectId);
      if (!renewalRequestsByProject.has(key)) renewalRequestsByProject.set(key, serializeProjectSubscriptionRenewalRequest(request));
    }
    return projects.map(p => ({
      ...projectResponseValue(p),
      id: p._id.toString(),
      subscription: getEffectiveProjectSubscription(
        subscriptionsByProject.get(String(p._id)) || null,
        renewalRequestsByProject.get(String(p._id)) || null,
      ),
      subscriptionRenewalRequest: renewalRequestsByProject.get(String(p._id)) || null,
    })) as any;
  }

  async getProject(id: string): Promise<Project | undefined> {
    const project = await ProjectModel.findById(id).populate("orderId", "serviceType sector businessName planTier notes totalAmount items planPeriod planSegment").populate("managerId", "username fullName");
    if (!project) return undefined as any;
    const [subscriptionSource, renewalRequestSource] = await Promise.all([
      ProjectSubscriptionModel.findOne({ projectId: project._id }).lean(),
      (await import("./models")).ProjectSubscriptionRenewalRequestModel.findOne({ projectId: project._id }).sort({ createdAt: -1 }).lean(),
    ]);
    const subscription = serializeProjectSubscription(subscriptionSource);
    const renewalRequest = serializeProjectSubscriptionRenewalRequest(renewalRequestSource);
    return {
      ...projectResponseValue(project),
      id: project._id.toString(),
      subscription: getEffectiveProjectSubscription(subscription, renewalRequest),
      subscriptionRenewalRequest: renewalRequest,
    } as any;
  }

  async updateProject(id: string, updates: Partial<InsertProject>): Promise<Project> {
    const project = await ProjectModel.findByIdAndUpdate(id, updates, { new: true });
    if (!project) throw new Error("Record not found");
    return { ...project.toObject(), id: project._id.toString() } as any;
  }

  async createTask(task: InsertTask): Promise<Task> {
    const newTask = await TaskModel.create(task);
    return { ...newTask.toObject(), id: newTask._id.toString() } as any;
  }

  async updateTask(id: string, updates: Partial<InsertTask>): Promise<Task> {
    const task = await TaskModel.findByIdAndUpdate(id, updates, { new: true });
    if (!task) throw new Error("Record not found");
    return { ...task.toObject(), id: task._id.toString() } as any;
  }

  async getMessages(projectId: string): Promise<Message[]> {
    const messages = await MessageModel.find({ projectId });
    return messages.map(m => ({ ...m.toObject(), id: m._id.toString() })) as any;
  }

  async createMessage(message: InsertMessage): Promise<Message> {
    const newMessage = await MessageModel.create(message);
    return { ...newMessage.toObject(), id: newMessage._id.toString() } as any;
  }

  // Project Vault
  async getVaultItems(projectId: string): Promise<ProjectVault[]> {
    const items = await ProjectVaultModel.find({ projectId });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as any;
  }

  async createVaultItem(item: InsertProjectVault): Promise<ProjectVault> {
    const newItem = await ProjectVaultModel.create(item);
    return { ...newItem.toObject(), id: newItem._id.toString() } as any;
  }

  async updateVaultItem(id: string, updates: Partial<InsertProjectVault>): Promise<ProjectVault> {
    const item = await ProjectVaultModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  // News
  async getNews(): Promise<News[]> {
    const items = await NewsModel.find().sort({ publishedAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as any;
  }

  async createNews(news: InsertNews): Promise<News> {
    const item = await NewsModel.create(news);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateNews(id: string, updates: Partial<InsertNews>): Promise<News> {
    const item = await NewsModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deleteNews(id: string): Promise<void> {
    await NewsModel.findByIdAndDelete(id);
  }

  // Jobs
  async getJobs(): Promise<Job[]> {
    const items = await JobModel.find().sort({ createdAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as any;
  }

  async createJob(job: InsertJob): Promise<Job> {
    const item = await JobModel.create(job);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateJob(id: string, updates: Partial<InsertJob>): Promise<Job> {
    const item = await JobModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deleteJob(id: string): Promise<void> {
    await JobModel.findByIdAndDelete(id);
  }

  async getApplications(jobId?: string): Promise<Application[]> {
    const query = jobId ? { jobId } : {};
    const items = await ApplicationModel.find(query).sort({ appliedAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as any;
  }

  async createApplication(application: InsertApplication): Promise<Application> {
    const item = await ApplicationModel.create(application);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateApplication(id: string, updates: Partial<InsertApplication>): Promise<Application> {
    const item = await ApplicationModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  // Sector Templates
  async getSectorTemplates(): Promise<SectorTemplate[]> {
    const items = await SectorTemplateModel.find().sort({ sortOrder: 1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as SectorTemplate[];
  }

  async getSectorTemplate(id: string): Promise<SectorTemplate | undefined> {
    const item = await SectorTemplateModel.findById(id);
    return item ? ({ ...item.toObject(), id: item._id.toString() } as SectorTemplate) : undefined;
  }

  async getSectorTemplateBySlug(slug: string): Promise<SectorTemplate | undefined> {
    const item = await SectorTemplateModel.findOne({ slug });
    return item ? ({ ...item.toObject(), id: item._id.toString() } as SectorTemplate) : undefined;
  }

  async createSectorTemplate(template: InsertSectorTemplate): Promise<SectorTemplate> {
    const item = await SectorTemplateModel.create(template);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateSectorTemplate(id: string, updates: Partial<InsertSectorTemplate>): Promise<SectorTemplate> {
    const item = await SectorTemplateModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deleteSectorTemplate(id: string): Promise<void> {
    await SectorTemplateModel.findByIdAndDelete(id);
  }

  // Pricing Plans
  async getPricingPlans(): Promise<PricingPlan[]> {
    const items = await PricingPlanModel.find({ status: "active" }).sort({ sortOrder: 1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as PricingPlan[];
  }

  async getPricingPlan(id: string): Promise<PricingPlan | undefined> {
    const item = await PricingPlanModel.findById(id);
    return item ? ({ ...item.toObject(), id: item._id.toString() } as PricingPlan) : undefined;
  }

  async createPricingPlan(plan: InsertPricingPlan): Promise<PricingPlan> {
    const item = await PricingPlanModel.create(plan);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updatePricingPlan(id: string, updates: Partial<InsertPricingPlan>): Promise<PricingPlan> {
    const item = await PricingPlanModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deletePricingPlan(id: string): Promise<void> {
    await PricingPlanModel.findByIdAndDelete(id);
  }

  // Partners
  async getPartners(): Promise<Partner[]> {
    const items = await PartnerModel.find({ isActive: true }).sort({ sortOrder: 1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as Partner[];
  }

  async getAllPartners(): Promise<Partner[]> {
    const items = await PartnerModel.find({}).sort({ sortOrder: 1, createdAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as Partner[];
  }

  async createPartner(partner: InsertPartner): Promise<Partner> {
    const item = await PartnerModel.create(partner);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updatePartner(id: string, updates: Partial<InsertPartner>): Promise<Partner> {
    const item = await PartnerModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deletePartner(id: string): Promise<void> {
    await PartnerModel.findByIdAndDelete(id);
  }

  async getModificationRequests(userId?: string): Promise<ModificationRequest[]> {
    const query = userId ? { userId } : {};
    const items = await ModificationRequestModel.find(query).sort({ createdAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as ModificationRequest[];
  }

  async createModificationRequest(data: InsertModificationRequest): Promise<ModificationRequest> {
    const item = await ModificationRequestModel.create(data);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateModificationRequest(id: string, data: Partial<InsertModificationRequest>): Promise<ModificationRequest> {
    const item = await ModificationRequestModel.findByIdAndUpdate(id, data, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deleteModificationRequest(id: string): Promise<void> {
    await ModificationRequestModel.findByIdAndDelete(id);
  }

  // Qirox Products
  async getQiroxProducts(filters?: { category?: string; serviceSlug?: string; active?: boolean }): Promise<QiroxProduct[]> {
    const query: any = {};
    if (filters?.category) query.category = filters.category;
    if (filters?.serviceSlug) query.serviceSlug = filters.serviceSlug;
    if (filters?.active !== undefined) query.isActive = filters.active;
    const items = await QiroxProductModel.find(query).sort({ displayOrder: 1, createdAt: -1 });
    return items.map(i => ({ ...i.toObject(), id: i._id.toString() })) as QiroxProduct[];
  }

  async getQiroxProduct(id: string): Promise<QiroxProduct | undefined> {
    const item = await QiroxProductModel.findById(id);
    return item ? { ...item.toObject(), id: item._id.toString() } as QiroxProduct : undefined;
  }

  async createQiroxProduct(product: InsertQiroxProduct): Promise<QiroxProduct> {
    const item = await QiroxProductModel.create(product);
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async updateQiroxProduct(id: string, updates: Partial<InsertQiroxProduct>): Promise<QiroxProduct> {
    const item = await QiroxProductModel.findByIdAndUpdate(id, updates, { new: true });
    if (!item) throw new Error("Record not found");
    return { ...item.toObject(), id: item._id.toString() } as any;
  }

  async deleteQiroxProduct(id: string): Promise<void> {
    await QiroxProductModel.findByIdAndDelete(id);
  }

  // Cart
  async getCart(userId: string): Promise<Cart | undefined> {
    const cart = await CartModel.findOne({ userId });
    return cart ? { ...cart.toObject(), id: cart._id.toString(), items: cart.items.map((i: any) => ({ ...i.toObject ? i.toObject() : i, id: i._id?.toString() })) } as any : undefined;
  }

  async upsertCartItem(userId: string, item: CartItem): Promise<Cart> {
    const { _id, id, ...safeItem } = item as any;
    let cart = await CartModel.findOne({ userId });
    if (!cart) {
      cart = await CartModel.create({ userId, items: [safeItem] });
    } else {
      // Enforce one plan per cart: replace any existing plan/service with the new one
      if (safeItem.type === "plan" || safeItem.type === "service") {
        cart.items = (cart.items as any[]).filter((i: any) => i.type !== "plan" && i.type !== "service") as any;
      }
      cart.items.push(safeItem as any);
      await cart.save();
    }
    return { ...cart.toObject(), id: cart._id.toString(), items: cart.items.map((i: any) => ({ ...i, id: i._id?.toString() })) } as any;
  }

  async removeCartItem(userId: string, itemId: string): Promise<Cart> {
    const cart = await CartModel.findOneAndUpdate(
      { userId },
      { $pull: { items: { _id: itemId } } },
      { new: true }
    );
    return { ...cart.toObject(), id: cart._id.toString(), items: cart.items.map((i: any) => ({ ...i, id: i._id?.toString() })) } as any;
  }

  async updateCartItem(userId: string, itemId: string, qty: number): Promise<Cart> {
    const cart = await CartModel.findOne({ userId });
    if (cart) {
      const item = cart.items.find((i: any) => i._id?.toString() === itemId);
      if (item) { (item as any).qty = qty; }
      await cart.save();
    }
    return { ...cart.toObject(), id: cart._id.toString(), items: cart.items.map((i: any) => ({ ...i, id: i._id?.toString() })) } as any;
  }

  async clearCart(userId: string): Promise<void> {
    await CartModel.findOneAndUpdate({ userId }, { items: [], couponCode: null, discountAmount: 0 });
  }

  async applyCoupon(userId: string, couponCode: string, discount: number): Promise<Cart> {
    const cart = await CartModel.findOneAndUpdate(
      { userId },
      { couponCode, discountAmount: discount },
      { new: true, upsert: true }
    );
    return { ...cart.toObject(), id: cart._id.toString(), items: cart.items.map((i: any) => ({ ...i, id: i._id?.toString() })) } as any;
  }

  // Order Specs
  async getOrderSpecs(orderId: string): Promise<OrderSpecs | undefined> {
    const specs = await OrderSpecsModel.findOne({ orderId });
    return specs ? { ...specs.toObject(), id: specs._id.toString() } as any : undefined;
  }

  async upsertOrderSpecs(orderId: string, data: Partial<OrderSpecs>): Promise<OrderSpecs> {
    const specs = await OrderSpecsModel.findOneAndUpdate(
      { orderId },
      { ...data, orderId },
      { new: true, upsert: true }
    );
    return { ...specs.toObject(), id: specs._id.toString() } as any;
  }
}

export const storage = new MongoStorage();
